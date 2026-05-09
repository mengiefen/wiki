/**
 * WikiLLMProvider backed by the Anthropic Messages API (@anthropic-ai/sdk v0).
 *
 * Capabilities vs. other providers:
 *   - thinking: true  — extended thinking via `thinking: { type: "enabled", budget_tokens }`
 *   - caching: true   — prompt caching via `cache_control: { type: "ephemeral" }` on content blocks
 *   - All other capabilities (streaming, tools, vision, modelListing) also true.
 *
 * Key Anthropic API differences handled here:
 *   - System prompt → top-level `system:` param (never a role:"system" message)
 *   - `max_tokens` is required in the API → defaults to 8_192
 *   - Thinking is a first-class param (no beta header needed in SDK v0.42+)
 *   - Cache tokens: `cache_creation_input_tokens` (write) / `cache_read_input_tokens` (read)
 *   - Tool input in responses is already parsed JSON (not a string like OpenAI)
 *   - Stream events: typed protocol — message_start, content_block_*, message_delta, message_stop
 *   - Thinking blocks emit `thinking_delta` AND `signature_delta` for multi-turn continuity
 *
 * API key resolution order:
 *   1. `options.apiKey` (from wiki.config.json llm.apiKey)
 *   2. `process.env.ANTHROPIC_API_KEY`
 */

import type {
  PromptCallOptions,
  PromptContentBlock,
  PromptContext,
  PromptImageBlock,
  PromptMessage,
  PromptResult,
  PromptStreamEvent,
  PromptTextBlock,
  PromptThinkingBlock,
  ThinkingLevel,
  WikiLLMProvider,
  WikiModelInfo,
  WikiProviderCapabilities,
  WikiTool,
  WikiToolCall,
  WikiToolResult,
} from "../llm-provider.js";
import { WikiProviderError } from "../llm-provider.js";

// ---------------------------------------------------------------------------
// Anthropic SDK shape (minimal — injectable for tests)
// ---------------------------------------------------------------------------

type ATextBlockParam = {
  type: "text";
  text: string;
  cache_control?: { type: "ephemeral" } | null;
};

type AImageBlockParam = {
  type: "image";
  source: { type: "base64"; media_type: string; data: string };
};

type AToolResultBlockParam = {
  type: "tool_result";
  tool_use_id: string;
  content: string | ATextBlockParam[];
  is_error?: boolean;
};

type AToolUseBlockParam = {
  type: "tool_use";
  id: string;
  name: string;
  input: unknown;
};

type AThinkingBlockParam = {
  type: "thinking";
  thinking: string;
  signature: string;
};

type AUserContent = string | Array<ATextBlockParam | AImageBlockParam | AToolResultBlockParam>;
type AAssistantContent = string | Array<ATextBlockParam | AToolUseBlockParam | AThinkingBlockParam>;

type AMessageParam =
  | { role: "user"; content: AUserContent }
  | { role: "assistant"; content: AAssistantContent };

type ATool = {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
};

type AThinkingConfigEnabled = { type: "enabled"; budget_tokens: number };
type AThinkingConfigDisabled = { type: "disabled" };
type AThinkingConfig = AThinkingConfigEnabled | AThinkingConfigDisabled;

// Response content blocks
type ATextBlock = { type: "text"; text: string };
type AThinkingBlock = { type: "thinking"; thinking: string; signature: string };
type AToolUseBlock = { type: "tool_use"; id: string; name: string; input: unknown };
type AContentBlock = ATextBlock | AThinkingBlock | AToolUseBlock;

type AUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number | null;
  cache_creation_input_tokens: number | null;
};

type AMessageDeltaUsage = {
  input_tokens: number | null;
  output_tokens: number;
  cache_read_input_tokens: number | null;
  cache_creation_input_tokens: number | null;
};

type AStopReason = "end_turn" | "max_tokens" | "tool_use" | "stop_sequence" | "pause_turn" | "refusal";

// Streaming event types — exact SDK names
type AStreamEvent =
  | { type: "message_start"; message: { model: string; usage: AUsage } }
  | { type: "content_block_start"; index: number; content_block: AContentBlock }
  | { type: "content_block_delta"; index: number; delta: AContentBlockDelta }
  | { type: "content_block_stop"; index: number }
  | { type: "message_delta"; delta: { stop_reason: AStopReason | null }; usage: AMessageDeltaUsage }
  | { type: "message_stop" };

type AContentBlockDelta =
  | { type: "text_delta"; text: string }
  | { type: "thinking_delta"; thinking: string }
  | { type: "input_json_delta"; partial_json: string }
  | { type: "signature_delta"; signature: string };

type AMessage = {
  id: string;
  content: AContentBlock[];
  model: string;
  stop_reason: AStopReason | null;
  usage: AUsage;
};

type ANonStreamingParams = {
  model: string;
  max_tokens: number;
  messages: AMessageParam[];
  system?: string;
  tools?: ATool[];
  thinking?: AThinkingConfig;
  stream?: false;
};

type AStreamingParams = {
  model: string;
  max_tokens: number;
  messages: AMessageParam[];
  system?: string;
  tools?: ATool[];
  thinking?: AThinkingConfig;
  stream: true;
};

type AModelInfo = {
  id: string;
  display_name: string;
  created_at: string;
  max_tokens?: number | null;
  max_input_tokens?: number | null;
  capabilities?: {
    image_input?: { supported: boolean };
    thinking?: { supported: boolean };
  } | null;
};

/**
 * Minimal subset of the Anthropic SDK that AnthropicProvider depends on.
 * Tests inject a fake; production uses `new Anthropic({ apiKey })`.
 */
export interface AnthropicClientLike {
  messages: {
    create(params: ANonStreamingParams): Promise<AMessage>;
    create(params: AStreamingParams): Promise<AsyncIterable<AStreamEvent>>;
    create(params: ANonStreamingParams | AStreamingParams): Promise<AMessage | AsyncIterable<AStreamEvent>>;
  };
  models: {
    list(): AsyncIterable<AModelInfo>;
  };
}

// ---------------------------------------------------------------------------
// Provider options
// ---------------------------------------------------------------------------

export interface AnthropicProviderOptions {
  /**
   * Anthropic API key. Falls back to `process.env.ANTHROPIC_API_KEY` when omitted.
   */
  apiKey?: string;
  /**
   * Base URL override for proxies or Bedrock-compat endpoints.
   * Defaults to `https://api.anthropic.com`.
   */
  baseUrl?: string;
  /** Default model. Falls back to `"claude-3-5-sonnet-20241022"` when omitted. */
  model?: string;
  /** Idle timeout in milliseconds. Not forwarded to the SDK (use AbortSignal). */
  timeoutMs?: number;
  /**
   * Optional factory used by tests to inject a fake client.
   * Production code leaves this undefined — the real SDK is instantiated lazily.
   */
  clientFactory?: () => AnthropicClientLike;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_MODEL = "claude-3-5-sonnet-20241022";
const DEFAULT_MAX_TOKENS = 8_192;

/** ThinkingLevel → budget_tokens */
const THINKING_BUDGET: Record<ThinkingLevel, number> = {
  low: 1_024,
  medium: 8_192,
  high: 32_768,
};

// ---------------------------------------------------------------------------
// Provider implementation
// ---------------------------------------------------------------------------

/**
 * WikiLLMProvider backed by the Anthropic Messages API.
 *
 * Implements: capabilities(), complete(), stream(), listModels().
 *
 * Uses the `AnthropicClientLike` interface so tests can inject a fake without
 * touching the real SDK. The real `Anthropic` client is instantiated lazily on
 * the first call when no `clientFactory` is provided.
 */
export class AnthropicProvider implements WikiLLMProvider {
  readonly name = "anthropic";

  private readonly options: AnthropicProviderOptions;
  private lazyClient: AnthropicClientLike | undefined;

  constructor(options: AnthropicProviderOptions = {}) {
    this.options = options;
  }

  capabilities(): WikiProviderCapabilities {
    return {
      streaming: true,
      tools: true,
      vision: true,
      thinking: true,
      caching: true,
      modelListing: true,
    };
  }

  async complete(context: PromptContext, options: PromptCallOptions = {}): Promise<PromptResult> {
    const client = this.getClient();
    const model = options.model ?? this.options.model ?? DEFAULT_MODEL;
    const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;

    try {
      const params: ANonStreamingParams = {
        model,
        max_tokens: maxTokens,
        messages: this.buildMessages(context, options),
        ...(context.systemPrompt ? { system: context.systemPrompt } : {}),
        ...(context.tools ? { tools: this.buildTools(context.tools) } : {}),
        ...(options.thinking ? { thinking: this.buildThinkingConfig(options.thinking) } : {}),
      };

      const response = await client.messages.create(params) as AMessage;

      const content = this.buildContent(response.content);
      const text = content
        .filter((b): b is PromptTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");

      const usage: PromptResult["usage"] = {
        input: response.usage.input_tokens,
        output: response.usage.output_tokens,
        totalTokens: response.usage.input_tokens + response.usage.output_tokens,
        ...(response.usage.cache_read_input_tokens != null
          ? { cacheRead: response.usage.cache_read_input_tokens }
          : {}),
        ...(response.usage.cache_creation_input_tokens != null
          ? { cacheWrite: response.usage.cache_creation_input_tokens }
          : {}),
      };

      return {
        text,
        content,
        stopReason: this.mapStopReason(response.stop_reason),
        provider: this.name,
        model: response.model ?? model,
        usage,
        timestamp: Date.now(),
      };
    } catch (err) {
      return {
        text: "",
        content: [],
        stopReason: "error",
        provider: this.name,
        model,
        timestamp: Date.now(),
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    }
  }

  stream(
    context: PromptContext,
    options: PromptCallOptions = {},
  ): AsyncGenerator<PromptStreamEvent, PromptResult> {
    const self = this;
    return (async function* (): AsyncGenerator<PromptStreamEvent, PromptResult> {
      const model = options.model ?? self.options.model ?? DEFAULT_MODEL;
      const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
      yield { type: "start", partial: { provider: self.name, model } };

      const client = self.getClient();
      let rawStream: AsyncIterable<AStreamEvent>;
      try {
        const streamParams: AStreamingParams = {
          model,
          max_tokens: maxTokens,
          messages: self.buildMessages(context, options),
          ...(context.systemPrompt ? { system: context.systemPrompt } : {}),
          ...(context.tools ? { tools: self.buildTools(context.tools) } : {}),
          ...(options.thinking ? { thinking: self.buildThinkingConfig(options.thinking) } : {}),
          stream: true,
        };
        rawStream = await client.messages.create(streamParams) as AsyncIterable<AStreamEvent>;
      } catch (err) {
        const result: PromptResult = {
          text: "",
          content: [],
          stopReason: "error",
          provider: self.name,
          model,
          timestamp: Date.now(),
          errorMessage: err instanceof Error ? err.message : String(err),
        };
        yield { type: "error", result };
        return result;
      }

      // Per-block accumulators keyed by block index
      type BlockAccum =
        | { kind: "text"; text: string }
        | { kind: "thinking"; thinking: string; signature: string }
        | { kind: "tool_use"; id: string; name: string; rawArgs: string };

      const blockMap = new Map<number, BlockAccum>();
      let responseModel = model;
      let finalStopReason: AStopReason | null = null;
      let finalUsage: AMessageDeltaUsage | null = null;

      try {
        for await (const event of rawStream) {
          switch (event.type) {
            case "message_start":
              responseModel = event.message.model ?? model;
              break;

            case "content_block_start": {
              const cb = event.content_block;
              if (cb.type === "text") {
                blockMap.set(event.index, { kind: "text", text: "" });
              } else if (cb.type === "thinking") {
                blockMap.set(event.index, { kind: "thinking", thinking: "", signature: "" });
              } else if (cb.type === "tool_use") {
                blockMap.set(event.index, { kind: "tool_use", id: cb.id, name: cb.name, rawArgs: "" });
              }
              break;
            }

            case "content_block_delta": {
              const accum = blockMap.get(event.index);
              const delta = event.delta;

              if (delta.type === "text_delta" && accum?.kind === "text") {
                accum.text += delta.text;
                yield {
                  type: "text_delta",
                  contentIndex: event.index,
                  delta: delta.text,
                  partial: { text: accum.text, provider: self.name },
                };
              } else if (delta.type === "thinking_delta" && accum?.kind === "thinking") {
                accum.thinking += delta.thinking;
                yield {
                  type: "thinking_delta",
                  contentIndex: event.index,
                  delta: delta.thinking,
                  partial: { provider: self.name },
                };
              } else if (delta.type === "signature_delta" && accum?.kind === "thinking") {
                accum.signature += delta.signature;
                // Signature is metadata for multi-turn continuity — no delta event emitted
              } else if (delta.type === "input_json_delta" && accum?.kind === "tool_use") {
                accum.rawArgs += delta.partial_json;
                yield {
                  type: "tool_call_delta",
                  contentIndex: event.index,
                  delta: delta.partial_json,
                  partial: { provider: self.name },
                };
              }
              break;
            }

            case "content_block_stop": {
              const accum = blockMap.get(event.index);
              if (accum?.kind === "tool_use") {
                let parsedArgs: Record<string, unknown> = {};
                try {
                  parsedArgs = JSON.parse(accum.rawArgs) as Record<string, unknown>;
                } catch {
                  parsedArgs = { _raw: accum.rawArgs };
                }
                const toolCall: WikiToolCall = {
                  type: "tool_call",
                  id: accum.id,
                  name: accum.name,
                  arguments: parsedArgs,
                };
                yield {
                  type: "tool_call_done",
                  contentIndex: event.index,
                  toolCall,
                  partial: { provider: self.name },
                };
              }
              break;
            }

            case "message_delta":
              finalStopReason = event.delta.stop_reason;
              finalUsage = event.usage;
              break;

            case "message_stop":
              break;
          }
        }
      } catch (err) {
        const partial = self.buildStreamContent(blockMap);
        const result: PromptResult = {
          text: partial.text,
          content: partial.blocks,
          stopReason: "error",
          provider: self.name,
          model: responseModel,
          timestamp: Date.now(),
          errorMessage: err instanceof Error ? err.message : String(err),
        };
        yield { type: "error", result };
        return result;
      }

      const { text, blocks } = self.buildStreamContent(blockMap);
      const usage = finalUsage
        ? {
            input: finalUsage.input_tokens ?? 0,
            output: finalUsage.output_tokens,
            totalTokens: (finalUsage.input_tokens ?? 0) + finalUsage.output_tokens,
            ...(finalUsage.cache_read_input_tokens != null
              ? { cacheRead: finalUsage.cache_read_input_tokens }
              : {}),
            ...(finalUsage.cache_creation_input_tokens != null
              ? { cacheWrite: finalUsage.cache_creation_input_tokens }
              : {}),
          }
        : undefined;

      const result: PromptResult = {
        text,
        content: blocks,
        stopReason: self.mapStopReason(finalStopReason),
        provider: self.name,
        model: responseModel,
        usage,
        timestamp: Date.now(),
      };
      yield { type: "done", result };
      return result;
    })();
  }

  async listModels(): Promise<WikiModelInfo[]> {
    const client = this.getClient();
    const models: WikiModelInfo[] = [];
    try {
      for await (const model of client.models.list()) {
        const supportsImage = model.capabilities?.image_input?.supported ?? false;
        const supportsThinking = model.capabilities?.thinking?.supported ?? false;
        const entry: WikiModelInfo = {
          id: model.id,
          name: model.display_name,
          input: supportsImage ? ["text", "image"] : ["text"],
          ...(model.max_input_tokens != null ? { contextWindow: model.max_input_tokens } : {}),
          ...(model.max_tokens != null ? { maxTokens: model.max_tokens } : {}),
          ...(supportsThinking ? { reasoning: true } : {}),
        };
        models.push(entry);
      }
      return models;
    } catch (err) {
      throw new WikiProviderError(
        this.name,
        `listModels failed: ${err instanceof Error ? err.message : String(err)}`,
        err,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private getClient(): AnthropicClientLike {
    if (this.options.clientFactory) {
      return this.options.clientFactory();
    }
    if (!this.lazyClient) {
      this.lazyClient = this.createRealClient();
    }
    return this.lazyClient;
  }

  private createRealClient(): AnthropicClientLike {
    const apiKey = this.options.apiKey ?? process.env["ANTHROPIC_API_KEY"];
    if (!apiKey) {
      throw new WikiProviderError(
        this.name,
        "No API key provided. Set llm.apiKey in wiki.config.json or export ANTHROPIC_API_KEY.",
      );
    }
    // Dynamic require avoids bundling the real SDK into tests.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { default: Anthropic } = require("@anthropic-ai/sdk") as {
      default: new (opts: Record<string, unknown>) => AnthropicClientLike;
    };
    return new Anthropic({
      apiKey,
      ...(this.options.baseUrl ? { baseURL: this.options.baseUrl } : {}),
    });
  }

  /**
   * Convert PromptContext messages to Anthropic MessageParam[], applying
   * `cache_control` to the last user message block when cacheHint is set.
   *
   * System prompt is NOT included here — it is passed as a separate top-level param.
   */
  private buildMessages(context: PromptContext, options: PromptCallOptions): AMessageParam[] {
    const result: AMessageParam[] = [];

    for (const msg of context.messages) {
      if (msg.role === "user") {
        const content = this.buildUserContent(msg);
        result.push({ role: "user", content });
      } else if (msg.role === "assistant") {
        const content = this.buildAssistantContent(msg);
        result.push({ role: "assistant", content });
      }
    }

    // Apply cache_control to the last content block of the last user message
    if (options.cacheHint && options.cacheHint !== "none" && result.length > 0) {
      const lastMsg = result[result.length - 1]!;
      if (lastMsg.role === "user") {
        lastMsg.content = this.applyCache(lastMsg.content as AUserContent);
      }
    }

    return result;
  }

  /**
   * Convert a user PromptMessage to Anthropic user content blocks.
   * Handles string content, text blocks, image blocks, and tool results.
   */
  private buildUserContent(msg: PromptMessage & { role: "user" }): AUserContent {
    if (typeof msg.content === "string") {
      return msg.content;
    }

    const blocks: Array<ATextBlockParam | AImageBlockParam | AToolResultBlockParam> = [];
    for (const block of msg.content) {
      if (block.type === "text") {
        blocks.push({ type: "text", text: (block as PromptTextBlock).text });
      } else if (block.type === "image") {
        const img = block as PromptImageBlock;
        blocks.push({ type: "image", source: { type: "base64", media_type: img.mimeType, data: img.data } });
      } else if (block.type === "tool_result") {
        const tr = block as WikiToolResult;
        blocks.push({
          type: "tool_result",
          tool_use_id: tr.toolCallId,
          content: typeof tr.content === "string"
            ? tr.content
            : tr.content.map((b) => ({ type: "text" as const, text: b.text })),
          ...(tr.isError ? { is_error: true } : {}),
        });
      }
    }
    return blocks;
  }

  /**
   * Convert an assistant PromptMessage to Anthropic assistant content blocks.
   * Handles string content, text blocks, tool calls, and thinking blocks.
   */
  private buildAssistantContent(msg: PromptMessage & { role: "assistant" }): AAssistantContent {
    if (typeof msg.content === "string") {
      return msg.content;
    }

    const blocks: Array<ATextBlockParam | AToolUseBlockParam | AThinkingBlockParam> = [];
    for (const block of msg.content) {
      if (block.type === "text") {
        blocks.push({ type: "text", text: (block as PromptTextBlock).text });
      } else if (block.type === "tool_call") {
        const tc = block as WikiToolCall;
        blocks.push({ type: "tool_use", id: tc.id, name: tc.name, input: tc.arguments });
      } else if (block.type === "thinking") {
        const th = block as PromptThinkingBlock;
        blocks.push({
          type: "thinking",
          thinking: th.thinking,
          signature: th.signature ?? "",
        });
      }
    }
    return blocks;
  }

  /**
   * Convert WikiTool[] to Anthropic Tool[] with `input_schema` (not `parameters`).
   */
  private buildTools(tools: WikiTool[]): ATool[] {
    return tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters as ATool["input_schema"],
    }));
  }

  /**
   * Convert Anthropic response content blocks to PromptContentBlock[].
   * Tool input is already parsed JSON (unlike OpenAI where it's a string).
   */
  private buildContent(blocks: AContentBlock[]): PromptContentBlock[] {
    const result: PromptContentBlock[] = [];
    for (const block of blocks) {
      if (block.type === "text") {
        result.push({ type: "text", text: block.text });
      } else if (block.type === "thinking") {
        result.push({ type: "thinking", thinking: block.thinking, signature: block.signature });
      } else if (block.type === "tool_use") {
        result.push({
          type: "tool_call",
          id: block.id,
          name: block.name,
          arguments: block.input as Record<string, unknown>,
        });
      }
    }
    return result;
  }

  /**
   * Build final content blocks and text from stream accumulators.
   */
  private buildStreamContent(
    blockMap: Map<number, { kind: string; text?: string; thinking?: string; signature?: string; id?: string; name?: string; rawArgs?: string }>,
  ): { text: string; blocks: PromptContentBlock[] } {
    const blocks: PromptContentBlock[] = [];
    let text = "";

    for (const [, accum] of [...blockMap.entries()].sort(([a], [b]) => a - b)) {
      if (accum.kind === "text") {
        const t = accum.text ?? "";
        text += t;
        if (t) blocks.push({ type: "text", text: t });
      } else if (accum.kind === "thinking") {
        blocks.push({
          type: "thinking",
          thinking: accum.thinking ?? "",
          signature: accum.signature ?? "",
        });
      } else if (accum.kind === "tool_use") {
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = JSON.parse(accum.rawArgs ?? "") as Record<string, unknown>;
        } catch {
          parsedArgs = { _raw: accum.rawArgs ?? "" };
        }
        blocks.push({
          type: "tool_call",
          id: accum.id ?? "",
          name: accum.name ?? "",
          arguments: parsedArgs,
        });
      }
    }

    return { text, blocks };
  }

  /**
   * Build the Anthropic `thinking` config from our PromptCallOptions.thinking.
   * - `true` defaults to `"medium"` (8_192 tokens)
   * - ThinkingLevel strings map to specific budgets
   */
  private buildThinkingConfig(thinking: boolean | ThinkingLevel): AThinkingConfig {
    if (thinking === false) return { type: "disabled" };
    const level: ThinkingLevel = thinking === true ? "medium" : thinking;
    return { type: "enabled", budget_tokens: THINKING_BUDGET[level] };
  }

  /**
   * Apply `cache_control: { type: "ephemeral" }` to the last content block of
   * a user message. If the content is a plain string, converts it to a block array first.
   */
  private applyCache(content: AUserContent): AUserContent {
    const blocks: Array<ATextBlockParam | AImageBlockParam | AToolResultBlockParam> =
      typeof content === "string"
        ? [{ type: "text", text: content }]
        : [...content] as Array<ATextBlockParam | AImageBlockParam | AToolResultBlockParam>;

    if (blocks.length === 0) return blocks;
    const last = blocks[blocks.length - 1]!;
    // Only text and image blocks accept cache_control — add it to the last block
    if (last.type === "text") {
      blocks[blocks.length - 1] = { ...last, cache_control: { type: "ephemeral" } } as ATextBlockParam;
    }
    return blocks;
  }

  /**
   * Map Anthropic StopReason to PromptStopReason.
   *
   * - `end_turn` / `stop_sequence` → "stop"
   * - `max_tokens`                 → "length"
   * - `tool_use`                   → "tool_use"
   * - `pause_turn` / `refusal`     → "stop" (defensive default)
   */
  private mapStopReason(stopReason: AStopReason | null | undefined): PromptResult["stopReason"] {
    switch (stopReason) {
      case "end_turn":
      case "stop_sequence":
        return "stop";
      case "max_tokens":
        return "length";
      case "tool_use":
        return "tool_use";
      case "pause_turn":
      case "refusal":
      default:
        return "stop";
    }
  }
}
