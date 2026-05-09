/**
 * WikiLLMProvider backed by the OpenAI Chat Completions API (openai v6 SDK).
 *
 * Capabilities: native streaming, tool use, vision (image_url), model listing.
 * Thinking / reasoning tokens and prompt caching are not wired in this phase.
 *
 * API key resolution order:
 *   1. `options.apiKey` (from wiki.config.json llm.apiKey)
 *   2. `process.env.OPENAI_API_KEY`
 *
 * Base URL override (options.baseUrl) enables Azure OpenAI, Ollama-compat, and
 * any OpenAI-compatible proxy without code changes.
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
  WikiLLMProvider,
  WikiModelInfo,
  WikiProviderCapabilities,
  WikiTool,
  WikiToolCall,
} from "../llm-provider.js";
import { WikiProviderError } from "../llm-provider.js";

// ---------------------------------------------------------------------------
// OpenAI SDK shape (minimal — injectable for tests)
// ---------------------------------------------------------------------------

type ChatMessageParam =
  | { role: "system"; content: string }
  | { role: "user"; content: string | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }> }
  | { role: "assistant"; content: string | null; tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }> }
  | { role: "tool"; content: string; tool_call_id: string };

type ChatTool = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

type ChatCompletion = {
  id: string;
  choices: Array<{
    finish_reason: string;
    message: {
      role: "assistant";
      content: string | null;
      tool_calls?: Array<{
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }>;
    };
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  model?: string;
};

type ChatCompletionChunk = {
  choices: Array<{
    delta: {
      role?: string;
      content?: string | null;
      tool_calls?: Array<{
        index: number;
        id?: string;
        type?: "function";
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  model?: string;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
};

type ChatCreateParamsBase = {
  model: string;
  messages: ChatMessageParam[];
  tools?: ChatTool[];
  temperature?: number;
  max_tokens?: number;
};

type ChatCreateParamsNonStreaming = ChatCreateParamsBase & { stream?: false };
type ChatCreateParamsStreaming = ChatCreateParamsBase & { stream: true };

/**
 * Minimal subset of the OpenAI SDK that OpenAIProvider depends on.
 * Tests inject a fake; production uses `new OpenAI({ apiKey, baseUrl })`.
 */
export interface OpenAIClientLike {
  chat: {
    completions: {
      create(params: ChatCreateParamsNonStreaming): Promise<ChatCompletion>;
      create(params: ChatCreateParamsStreaming): Promise<AsyncIterable<ChatCompletionChunk>>;
      create(params: ChatCreateParamsBase & { stream?: boolean }): Promise<ChatCompletion | AsyncIterable<ChatCompletionChunk>>;
    };
  };
  models: {
    list(): Promise<{ data: Array<{ id: string; object: string; created?: number }> }>;
  };
}

// ---------------------------------------------------------------------------
// Provider options
// ---------------------------------------------------------------------------

export interface OpenAIProviderOptions {
  /**
   * OpenAI API key. Falls back to `process.env.OPENAI_API_KEY` when omitted.
   */
  apiKey?: string;
  /**
   * Base URL override for Azure OpenAI, Ollama-compat proxies, or other
   * OpenAI-compatible endpoints. Defaults to `https://api.openai.com/v1`.
   */
  baseUrl?: string;
  /** Default model. Falls back to `"gpt-4o"` when omitted. */
  model?: string;
  /** Idle timeout in milliseconds. Not forwarded to the SDK (use AbortSignal). */
  timeoutMs?: number;
  /**
   * Optional factory used by tests to inject a fake client.
   * Production code leaves this undefined — the real SDK is instantiated lazily.
   */
  clientFactory?: () => OpenAIClientLike;
}

// ---------------------------------------------------------------------------
// Provider implementation
// ---------------------------------------------------------------------------

const DEFAULT_MODEL = "gpt-4o";

/**
 * Returns true when the OpenAI model ID indicates vision (image input) support.
 *
 * The OpenAI `Model` object has no capability fields — only `id`, `created`,
 * `object`, and `owned_by`. Name-based inference is the only option the API
 * provides. This mirrors OpenAI's own documented model capability matrix.
 */
function openAISupportsVision(id: string): boolean {
  const lower = id.toLowerCase();
  return (
    lower.includes("gpt-4o") ||
    lower.includes("gpt-4-turbo") ||
    lower.includes("gpt-4-vision") ||
    lower.includes("gpt-4.1") ||
    lower.includes("gpt-5")
  );
}

/**
 * Returns true when the OpenAI model ID indicates extended reasoning support.
 *
 * Reasoning models (o1, o3 families) expose `reasoning_effort` and think
 * before responding. Name-based detection is the only option the API provides.
 */
function openAISupportsReasoning(id: string): boolean {
  const lower = id.toLowerCase();
  return /^o[13](-|$)/.test(lower) || lower.startsWith("o1-") || lower.startsWith("o3-");
}

/**
 * WikiLLMProvider backed by the OpenAI Chat Completions API.
 *
 * Implements: capabilities(), complete(), stream(), listModels().
 *
 * Uses the `OpenAIClientLike` interface so tests can inject a fake without
 * touching the real SDK. The real `OpenAI` client is instantiated lazily on
 * the first call when no `clientFactory` is provided.
 */
export class OpenAIProvider implements WikiLLMProvider {
  readonly name = "openai";

  private readonly options: OpenAIProviderOptions;
  private lazyClient: OpenAIClientLike | undefined;

  constructor(options: OpenAIProviderOptions = {}) {
    this.options = options;
  }

  capabilities(): WikiProviderCapabilities {
    return {
      streaming: true,
      tools: true,
      vision: true,
      modelListing: true,
      thinking: false,
      caching: false,
    };
  }

  async complete(context: PromptContext, options: PromptCallOptions = {}): Promise<PromptResult> {
    const client = this.getClient();
    const model = options.model ?? this.options.model ?? DEFAULT_MODEL;

    try {
      const response = await client.chat.completions.create({
        model,
        messages: this.buildMessages(context),
        ...(context.tools ? { tools: this.buildTools(context.tools) } : {}),
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
        ...(options.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
      });

      const choice = response.choices[0];
      if (!choice) {
        return this.emptyResult(model);
      }

      const text = choice.message.content ?? "";
      const content = this.buildContent(choice.message);
      const stopReason = this.mapStopReason(choice.finish_reason);
      const usage = response.usage
        ? {
            input: response.usage.prompt_tokens,
            output: response.usage.completion_tokens,
            totalTokens: response.usage.total_tokens,
          }
        : undefined;

      return {
        text,
        content,
        stopReason,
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
      yield { type: "start", partial: { provider: self.name, model } };

      const client = self.getClient();
      let stream: AsyncIterable<ChatCompletionChunk>;
      try {
        stream = await client.chat.completions.create({
          model,
          messages: self.buildMessages(context),
          stream: true,
          ...(context.tools ? { tools: self.buildTools(context.tools) } : {}),
          ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
          ...(options.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
        }) as AsyncIterable<ChatCompletionChunk>;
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

      let fullText = "";
      let contentIndex = 0;
      let finalFinishReason: string | null | undefined;
      let responseModel = model;

      // Accumulator for in-progress tool calls indexed by their `index` field
      const toolCallAccum: Map<number, {
        id: string;
        name: string;
        argumentsRaw: string;
      }> = new Map();

      try {
        for await (const chunk of stream) {
          if (chunk.model) responseModel = chunk.model;

          const delta = chunk.choices[0]?.delta;
          const finishReason = chunk.choices[0]?.finish_reason;
          if (finishReason) finalFinishReason = finishReason;

          if (delta?.content) {
            fullText += delta.content;
            yield {
              type: "text_delta",
              contentIndex,
              delta: delta.content,
              partial: { text: fullText, provider: self.name },
            };
          }

          if (delta?.tool_calls) {
            for (const tc of delta.tool_calls) {
              const existing = toolCallAccum.get(tc.index);
              if (!existing) {
                toolCallAccum.set(tc.index, {
                  id: tc.id ?? `tc-${tc.index}`,
                  name: tc.function?.name ?? "",
                  argumentsRaw: tc.function?.arguments ?? "",
                });
              } else {
                if (tc.id) existing.id = tc.id;
                if (tc.function?.name) existing.name += tc.function.name;
                if (tc.function?.arguments) existing.argumentsRaw += tc.function.arguments;
              }

              yield {
                type: "tool_call_delta",
                contentIndex: contentIndex + tc.index + 1,
                delta: tc.function?.arguments ?? "",
                partial: { provider: self.name },
              };
            }
          }
        }
      } catch (err) {
        const result: PromptResult = {
          text: fullText,
          content: fullText ? [{ type: "text", text: fullText }] : [],
          stopReason: "error",
          provider: self.name,
          model: responseModel,
          timestamp: Date.now(),
          errorMessage: err instanceof Error ? err.message : String(err),
        };
        yield { type: "error", result };
        return result;
      }

      // Emit tool_call_done for each accumulated tool call
      const contentBlocks: PromptContentBlock[] = fullText
        ? [{ type: "text", text: fullText }]
        : [];

      for (const [idx, tc] of toolCallAccum) {
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = JSON.parse(tc.argumentsRaw) as Record<string, unknown>;
        } catch {
          parsedArgs = { _raw: tc.argumentsRaw };
        }
        const toolCall: WikiToolCall = {
          type: "tool_call",
          id: tc.id,
          name: tc.name,
          arguments: parsedArgs,
        };
        contentBlocks.push(toolCall);
        yield {
          type: "tool_call_done",
          contentIndex: contentIndex + idx + 1,
          toolCall,
          partial: { provider: self.name },
        };
      }

      const stopReason = self.mapStopReason(finalFinishReason ?? "stop");
      const result: PromptResult = {
        text: fullText,
        content: contentBlocks,
        stopReason,
        provider: self.name,
        model: responseModel,
        timestamp: Date.now(),
      };
      yield { type: "done", result };
      return result;
    })();
  }

  async listModels(): Promise<WikiModelInfo[]> {
    const client = this.getClient();
    try {
      const response = await client.models.list();
      return response.data
        .filter((m) => m.object === "model")
        .map((m) => {
          const entry: WikiModelInfo = {
            id: m.id,
            name: m.id,
            input: openAISupportsVision(m.id) ? ["text", "image"] : ["text"],
          };
          if (openAISupportsReasoning(m.id)) {
            entry.reasoning = true;
          }
          return entry;
        });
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

  private getClient(): OpenAIClientLike {
    if (this.options.clientFactory) {
      return this.options.clientFactory();
    }
    if (!this.lazyClient) {
      this.lazyClient = this.createRealClient();
    }
    return this.lazyClient;
  }

  private createRealClient(): OpenAIClientLike {
    const apiKey = this.options.apiKey ?? process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new WikiProviderError(
        this.name,
        "No API key provided. Set llm.apiKey in wiki.config.json or export OPENAI_API_KEY.",
      );
    }
    // Dynamic import avoids bundling the real SDK into tests.
    // We use require-style access at runtime so the module is only loaded when needed.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { default: OpenAI } = require("openai") as { default: new (opts: Record<string, unknown>) => OpenAIClientLike };
    return new OpenAI({
      apiKey,
      ...(this.options.baseUrl ? { baseURL: this.options.baseUrl } : {}),
    });
  }

  /**
   * Convert PromptContext messages to OpenAI ChatCompletionMessageParam[].
   * Handles string content and rich block arrays (text + image blocks).
   */
  private buildMessages(context: PromptContext): ChatMessageParam[] {
    const result: ChatMessageParam[] = [];

    if (context.systemPrompt) {
      result.push({ role: "system", content: context.systemPrompt });
    }

    for (const msg of context.messages) {
      if (msg.role === "user") {
        if (typeof msg.content === "string") {
          result.push({ role: "user", content: msg.content });
        } else {
          type UserBlock = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
          const richContent: UserBlock[] = [];
          for (const block of msg.content) {
            if (block.type === "text") {
              richContent.push({ type: "text", text: (block as PromptTextBlock).text });
            } else if (block.type === "image") {
              const img = block as PromptImageBlock;
              richContent.push({ type: "image_url", image_url: { url: `data:${img.mimeType};base64,${img.data}` } });
            }
          }
          result.push({ role: "user", content: richContent });
        }
      } else if (msg.role === "assistant") {
        if (typeof msg.content === "string") {
          result.push({ role: "assistant", content: msg.content });
        } else {
          const textContent = msg.content
            .filter((b): b is PromptTextBlock => b.type === "text")
            .map((b) => b.text)
            .join("");
          const toolCalls = msg.content
            .filter((b): b is WikiToolCall => b.type === "tool_call")
            .map((tc) => ({
              id: tc.id,
              type: "function" as const,
              function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
            }));
          result.push({
            role: "assistant",
            content: textContent || null,
            ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
          });
        }
      }
    }

    return result;
  }

  /**
   * Convert WikiTool[] to OpenAI ChatCompletionTool[].
   */
  private buildTools(tools: WikiTool[]): ChatTool[] {
    return tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));
  }

  /**
   * Build PromptContentBlock[] from an OpenAI assistant message.
   */
  private buildContent(
    message: ChatCompletion["choices"][number]["message"],
  ): PromptContentBlock[] {
    const blocks: PromptContentBlock[] = [];

    if (message.content) {
      blocks.push({ type: "text", text: message.content });
    }

    for (const tc of message.tool_calls ?? []) {
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = JSON.parse(tc.function.arguments) as Record<string, unknown>;
      } catch {
        parsedArgs = { _raw: tc.function.arguments };
      }
      blocks.push({
        type: "tool_call",
        id: tc.id,
        name: tc.function.name,
        arguments: parsedArgs,
      });
    }

    return blocks;
  }

  /**
   * Map OpenAI finish_reason to PromptStopReason.
   */
  private mapStopReason(finishReason: string | null | undefined): PromptResult["stopReason"] {
    switch (finishReason) {
      case "stop":       return "stop";
      case "length":     return "length";
      case "tool_calls": return "tool_use";
      case "content_filter": return "stop";
      default:           return "stop";
    }
  }

  private emptyResult(model: string): PromptResult {
    return {
      text: "",
      content: [],
      stopReason: "stop",
      provider: this.name,
      model,
      timestamp: Date.now(),
    };
  }
}
