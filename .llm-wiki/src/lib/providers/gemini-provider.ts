/**
 * WikiLLMProvider backed by the Google Gemini API (@google/genai SDK v1.x).
 *
 * Capabilities:
 *   - streaming:     true  — generateContentStream with per-chunk text/thinking/tool events
 *   - tools:         true  — functionDeclarations in config.tools
 *   - thinking:      true  — thinkingConfig.includeThoughts + thinkingBudget
 *   - vision:        true  — inlineData parts for base64 images
 *   - modelListing:  true  — ai.models.list() async pager
 *   - caching:       false — not wired in this phase
 *
 * Gemini content roles: "user" (human) and "model" (assistant) — no "system" role.
 * System prompts go in config.systemInstruction.
 *
 * API key resolution order:
 *   1. options.apiKey (from wiki.config.json llm.apiKey)
 *   2. process.env.GEMINI_API_KEY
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
// Gemini SDK shape (minimal — injectable for tests)
// ---------------------------------------------------------------------------

/** A single content part as accepted / returned by the Gemini API. */
export interface GeminiPart {
  text?: string;
  /** True when this part is a model thinking/reasoning block. */
  thought?: boolean;
  /** Opaque signature used to pass thinking blocks back for multi-turn continuity. */
  thoughtSignature?: string;
  inlineData?: { data: string; mimeType: string };
  functionCall?: { name?: string; args?: Record<string, unknown>; id?: string };
  functionResponse?: { name?: string; response?: Record<string, unknown>; id?: string };
}

/** A single turn in the Gemini conversation. */
export interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

/** Tool function declaration passed in config.tools. */
export interface GeminiFunctionDeclaration {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

export interface GeminiGenerateContentConfig {
  systemInstruction?: string;
  tools?: Array<{ functionDeclarations?: GeminiFunctionDeclaration[] }>;
  toolConfig?: {
    functionCallingConfig?: {
      mode?: "AUTO" | "ANY" | "NONE";
      allowedFunctionNames?: string[];
    };
  };
  thinkingConfig?: {
    includeThoughts?: boolean;
    /**
     * Token budget for thinking.
     * 0 = disable, -1 = automatic, positive = explicit limit.
     */
    thinkingBudget?: number;
  };
  temperature?: number;
  maxOutputTokens?: number;
  abortSignal?: AbortSignal;
}

export interface GeminiGenerateContentParams {
  model: string;
  contents: GeminiContent | GeminiContent[];
  config?: GeminiGenerateContentConfig;
}

export interface GeminiResponseCandidate {
  content?: { role?: string; parts?: GeminiPart[] };
  finishReason?: string;
}

export interface GeminiGenerateContentResponse {
  /** Convenience accessor: first non-thought text part from candidates[0]. */
  text?: string;
  candidates?: GeminiResponseCandidate[];
  /** Function calls from candidates[0] (convenience accessor). */
  functionCalls?: Array<{ name?: string; args?: Record<string, unknown>; id?: string }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
    thoughtsTokenCount?: number;
  };
  modelVersion?: string;
}

export interface GeminiModelInfo {
  name?: string;
  displayName?: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  supportedGenerationMethods?: string[];
}

/**
 * Minimal subset of the @google/genai SDK that GeminiProvider depends on.
 * Tests inject a fake; production loads GoogleGenAI via dynamic import.
 */
export interface GeminiClientLike {
  models: {
    generateContent(params: GeminiGenerateContentParams): Promise<GeminiGenerateContentResponse>;
    generateContentStream(
      params: GeminiGenerateContentParams,
    ): Promise<AsyncIterable<GeminiGenerateContentResponse>>;
    list(params?: unknown): Promise<AsyncIterable<GeminiModelInfo>>;
  };
}

// ---------------------------------------------------------------------------
// Provider options
// ---------------------------------------------------------------------------

export interface GeminiProviderOptions {
  /** Gemini API key. Falls back to process.env.GEMINI_API_KEY when omitted. */
  apiKey?: string;
  /** Default model. Falls back to "gemini-2.5-flash" when omitted. */
  model?: string;
  /** Idle timeout in milliseconds. Not forwarded to the SDK (use AbortSignal). */
  timeoutMs?: number;
  /**
   * Optional factory used by tests to inject a fake client.
   * Production leaves this undefined — the real SDK is loaded lazily.
   */
  clientFactory?: () => GeminiClientLike;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_MODEL = "gemini-2.5-flash";

/**
 * Thinking budget tokens for each ThinkingLevel.
 * -1 = automatic (Gemini chooses); positive = explicit limit.
 */
const THINKING_BUDGET: Record<ThinkingLevel, number> = {
  low: 1_024,
  medium: 8_192,
  high: 24_576,
};

// ---------------------------------------------------------------------------
// Provider implementation
// ---------------------------------------------------------------------------

/**
 * WikiLLMProvider backed by the Google Gemini API.
 *
 * Implements: capabilities(), complete(), stream(), listModels().
 *
 * Uses the GeminiClientLike interface so tests can inject a fake without
 * touching the real SDK. The real GoogleGenAI client is created lazily on the
 * first call when no clientFactory is provided.
 */
export class GeminiProvider implements WikiLLMProvider {
  readonly name = "gemini";

  private readonly options: GeminiProviderOptions;
  private clientPromise: Promise<GeminiClientLike> | undefined;

  constructor(options: GeminiProviderOptions = {}) {
    this.options = options;
  }

  capabilities(): WikiProviderCapabilities {
    return {
      streaming: true,
      tools: true,
      thinking: true,
      vision: true,
      modelListing: true,
      caching: false,
    };
  }

  async complete(context: PromptContext, options: PromptCallOptions = {}): Promise<PromptResult> {
    const model = options.model ?? this.options.model ?? DEFAULT_MODEL;

    try {
      const client = await this.getClient();
      const response = await client.models.generateContent({
        model,
        contents: this.buildContents(context),
        config: this.buildConfig(context, options),
      });

      return this.buildResult(response, model);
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

      let client: GeminiClientLike;
      try {
        client = await self.getClient();
      } catch (err) {
        const result = self.errorResult(model, err);
        yield { type: "error", result };
        return result;
      }

      let stream: AsyncIterable<GeminiGenerateContentResponse>;
      try {
        stream = await client.models.generateContentStream({
          model,
          contents: self.buildContents(context),
          config: self.buildConfig(context, options),
        });
      } catch (err) {
        const result = self.errorResult(model, err);
        yield { type: "error", result };
        return result;
      }

      let fullText = "";
      // Each thinking block accumulates separately; most responses have at most one.
      const thinkingBlocks: Array<{ text: string; signature?: string }> = [];
      let currentThinkingIdx = -1;
      const toolCalls: WikiToolCall[] = [];
      let finalFinishReason: string | undefined;
      let responseModel = model;
      const TEXT_CONTENT_IDX = 0;

      try {
        for await (const chunk of stream) {
          if (chunk.modelVersion) responseModel = chunk.modelVersion;

          const candidate = chunk.candidates?.[0];
          if (candidate?.finishReason) finalFinishReason = candidate.finishReason;

          const parts = candidate?.content?.parts ?? [];

          for (const part of parts) {
            if (part.thought && part.text) {
              // Thinking block delta
              if (currentThinkingIdx === -1 || part.thoughtSignature) {
                // New thinking block (or first one)
                thinkingBlocks.push({ text: part.text, signature: part.thoughtSignature });
                currentThinkingIdx = thinkingBlocks.length - 1;
              } else {
                thinkingBlocks[currentThinkingIdx].text += part.text;
                if (part.thoughtSignature) {
                  thinkingBlocks[currentThinkingIdx].signature = part.thoughtSignature;
                }
              }
              yield {
                type: "thinking_delta",
                contentIndex: 1 + currentThinkingIdx,
                delta: part.text,
                partial: { provider: self.name },
              };
            } else if (!part.thought && part.text) {
              // Regular text delta
              fullText += part.text;
              yield {
                type: "text_delta",
                contentIndex: TEXT_CONTENT_IDX,
                delta: part.text,
                partial: { text: fullText, provider: self.name },
              };
            } else if (part.functionCall) {
              // Function calls arrive complete (not streamed char-by-char)
              const fc = part.functionCall;
              const toolCall: WikiToolCall = {
                type: "tool_call",
                id: fc.id ?? fc.name ?? `fc-${toolCalls.length}`,
                name: fc.name ?? "unknown",
                arguments: fc.args ?? {},
              };
              toolCalls.push(toolCall);
              const tcIdx = TEXT_CONTENT_IDX + 1 + thinkingBlocks.length + (toolCalls.length - 1);
              yield {
                type: "tool_call_delta",
                contentIndex: tcIdx,
                delta: JSON.stringify(fc.args ?? {}),
                partial: { provider: self.name },
              };
              yield {
                type: "tool_call_done",
                contentIndex: tcIdx,
                toolCall,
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

      // Build final content blocks
      const contentBlocks: PromptContentBlock[] = [];

      // Thinking blocks first (Gemini thinks before responding)
      for (const tb of thinkingBlocks) {
        const block: PromptThinkingBlock = { type: "thinking", thinking: tb.text };
        if (tb.signature) block.signature = tb.signature;
        contentBlocks.push(block);
      }

      if (fullText) contentBlocks.push({ type: "text", text: fullText });
      contentBlocks.push(...toolCalls);

      const stopReason = self.mapFinishReason(finalFinishReason);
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
    const client = await this.getClient();
    try {
      const pager = await client.models.list();
      const models: WikiModelInfo[] = [];
      for await (const m of pager) {
        if (!m.name) continue;
        const methods = m.supportedGenerationMethods ?? [];
        if (!methods.includes("generateContent")) continue;

        const id = m.name.replace(/^models\//, "");
        const lower = id.toLowerCase();
        const entry: WikiModelInfo = {
          id,
          name: m.displayName ?? id,
          contextWindow: m.inputTokenLimit,
          maxTokens: m.outputTokenLimit,
          input: geminiSupportsVision(lower) ? ["text", "image"] : ["text"],
        };
        if (geminiSupportsReasoning(lower)) {
          entry.reasoning = true;
        }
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

  private getClient(): Promise<GeminiClientLike> {
    if (this.options.clientFactory) {
      return Promise.resolve(this.options.clientFactory());
    }
    if (!this.clientPromise) {
      this.clientPromise = this.createRealClient();
    }
    return this.clientPromise;
  }

  private async createRealClient(): Promise<GeminiClientLike> {
    const apiKey = this.options.apiKey ?? process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new WikiProviderError(
        this.name,
        "No API key provided. Set llm.apiKey in wiki.config.json or export GEMINI_API_KEY.",
      );
    }
    const { GoogleGenAI } = await import("@google/genai");
    return new GoogleGenAI({ apiKey }) as unknown as GeminiClientLike;
  }

  /**
   * Build the contents array for the API request from PromptContext.messages.
   *
   * Gemini roles: "user" and "model". Tool results (WikiToolResult) become
   * functionResponse parts in the user turn. Tool calls (WikiToolCall) in
   * assistant messages become functionCall parts in the model turn.
   */
  private buildContents(context: PromptContext): GeminiContent[] {
    const contents: GeminiContent[] = [];

    for (const msg of context.messages) {
      if (msg.role === "user") {
        contents.push(this.buildUserContent(msg, context.messages));
      } else if (msg.role === "assistant") {
        contents.push(this.buildModelContent(msg));
      }
    }

    return contents;
  }

  /**
   * Convert a PromptUserMessage to a Gemini user Content.
   *
   * WikiToolResult blocks are translated to functionResponse parts; the
   * function name is resolved by scanning backwards through prior messages
   * for the matching WikiToolCall (matched by toolCallId).
   */
  private buildUserContent(msg: PromptMessage & { role: "user" }, allMessages: PromptMessage[]): GeminiContent {
    const parts: GeminiPart[] = [];

    if (typeof msg.content === "string") {
      parts.push({ text: msg.content });
    } else {
      for (const block of msg.content) {
        if (block.type === "text") {
          parts.push({ text: (block as PromptTextBlock).text });
        } else if (block.type === "image") {
          const img = block as PromptImageBlock;
          parts.push({ inlineData: { data: img.data, mimeType: img.mimeType } });
        } else if (block.type === "tool_result") {
          const tr = block as WikiToolResult;
          const fnName = this.findToolCallName(allMessages, tr.toolCallId);
          const responseText =
            typeof tr.content === "string"
              ? tr.content
              : tr.content.map((b) => b.text).join("");
          parts.push({
            functionResponse: {
              id: tr.toolCallId,
              name: fnName,
              response: {
                output: responseText,
                ...(tr.isError ? { error: true } : {}),
              },
            },
          });
        }
      }
    }

    return { role: "user", parts };
  }

  /**
   * Convert a PromptAssistantMessage to a Gemini model Content.
   *
   * PromptThinkingBlock → part with thought: true.
   * WikiToolCall → functionCall part.
   * PromptTextBlock / string → text part.
   */
  private buildModelContent(msg: PromptMessage & { role: "assistant" }): GeminiContent {
    const parts: GeminiPart[] = [];

    if (typeof msg.content === "string") {
      parts.push({ text: msg.content });
    } else {
      for (const block of msg.content) {
        if (block.type === "text") {
          parts.push({ text: (block as PromptTextBlock).text });
        } else if (block.type === "thinking") {
          const tb = block as PromptThinkingBlock;
          const part: GeminiPart = { text: tb.thinking, thought: true };
          if (tb.signature) part.thoughtSignature = tb.signature;
          parts.push(part);
        } else if (block.type === "tool_call") {
          const tc = block as WikiToolCall;
          parts.push({
            functionCall: {
              id: tc.id,
              name: tc.name,
              args: tc.arguments,
            },
          });
        }
      }
    }

    return { role: "model", parts };
  }

  /**
   * Build GenerateContentConfig from PromptContext and call options.
   */
  private buildConfig(
    context: PromptContext,
    options: PromptCallOptions,
  ): GeminiGenerateContentConfig {
    const cfg: GeminiGenerateContentConfig = {};

    if (context.systemPrompt) {
      cfg.systemInstruction = context.systemPrompt;
    }

    if (context.tools && context.tools.length > 0) {
      cfg.tools = [{ functionDeclarations: this.buildFunctionDeclarations(context.tools) }];
      cfg.toolConfig = { functionCallingConfig: { mode: "AUTO" } };
    }

    if (options.thinking) {
      cfg.thinkingConfig = this.buildThinkingConfig(options.thinking);
    }

    if (options.temperature !== undefined) cfg.temperature = options.temperature;
    if (options.maxTokens !== undefined) cfg.maxOutputTokens = options.maxTokens;
    if (options.signal) cfg.abortSignal = options.signal;

    return cfg;
  }

  /**
   * Convert WikiTool[] to Gemini FunctionDeclaration[].
   * The parameters JSON Schema is forwarded as-is — Gemini accepts it directly.
   */
  private buildFunctionDeclarations(tools: WikiTool[]): GeminiFunctionDeclaration[] {
    return tools.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters as Record<string, unknown>,
    }));
  }

  /**
   * Translate the ThinkingLevel / boolean hint to Gemini thinkingConfig.
   * "true" uses automatic budget (-1).
   */
  private buildThinkingConfig(
    thinking: boolean | ThinkingLevel,
  ): GeminiGenerateContentConfig["thinkingConfig"] {
    if (thinking === true) {
      return { includeThoughts: true, thinkingBudget: -1 };
    }
    if (thinking === false) {
      return { includeThoughts: false, thinkingBudget: 0 };
    }
    return {
      includeThoughts: true,
      thinkingBudget: THINKING_BUDGET[thinking as ThinkingLevel],
    };
  }

  /**
   * Build a PromptResult from a non-streaming generateContent response.
   */
  private buildResult(response: GeminiGenerateContentResponse, model: string): PromptResult {
    const parts = response.candidates?.[0]?.content?.parts ?? [];
    const finishReason = response.candidates?.[0]?.finishReason;

    const contentBlocks: PromptContentBlock[] = [];
    let fullText = "";

    for (const part of parts) {
      if (part.thought && part.text) {
        const block: PromptThinkingBlock = { type: "thinking", thinking: part.text };
        if (part.thoughtSignature) block.signature = part.thoughtSignature;
        contentBlocks.push(block);
      } else if (!part.thought && part.text) {
        fullText += part.text;
      } else if (part.functionCall) {
        const fc = part.functionCall;
        contentBlocks.push({
          type: "tool_call",
          id: fc.id ?? fc.name ?? `fc-${contentBlocks.length}`,
          name: fc.name ?? "unknown",
          arguments: fc.args ?? {},
        });
      }
    }

    if (fullText) {
      // Insert text block after thinking blocks
      const firstNonThinking = contentBlocks.findIndex((b) => b.type !== "thinking");
      const insertAt = firstNonThinking === -1 ? contentBlocks.length : firstNonThinking;
      contentBlocks.splice(insertAt, 0, { type: "text", text: fullText });
    }

    const usage = response.usageMetadata
      ? {
          input: response.usageMetadata.promptTokenCount ?? 0,
          output: response.usageMetadata.candidatesTokenCount ?? 0,
          totalTokens: response.usageMetadata.totalTokenCount ?? 0,
        }
      : undefined;

    return {
      text: fullText,
      content: contentBlocks,
      stopReason: this.mapFinishReason(finishReason),
      provider: this.name,
      model: response.modelVersion ?? model,
      usage,
      timestamp: Date.now(),
    };
  }

  /**
   * Map a Gemini FinishReason string to our PromptStopReason.
   * Gemini uses uppercase strings ("STOP", "MAX_TOKENS", etc.).
   */
  private mapFinishReason(reason: string | undefined): PromptResult["stopReason"] {
    switch (reason) {
      case "STOP":
        return "stop";
      case "MAX_TOKENS":
        return "length";
      case "SAFETY":
      case "RECITATION":
      case "LANGUAGE":
      case "OTHER":
      case "BLOCKLIST":
      case "PROHIBITED_CONTENT":
      case "SPII":
        return "stop";
      case "MALFORMED_FUNCTION_CALL":
      case "UNEXPECTED_TOOL_CALL":
        return "tool_use";
      default:
        return "stop";
    }
  }

  /**
   * Scan backwards through the message history to find the function name
   * that corresponds to a given tool call ID.
   *
   * Gemini's functionResponse part requires the function name; since our
   * WikiToolResult only carries a toolCallId, we look it up in prior turns.
   */
  private findToolCallName(messages: PromptMessage[], toolCallId: string): string {
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg.role !== "assistant") continue;
      const blocks = typeof msg.content === "string" ? [] : msg.content;
      for (const block of blocks) {
        if (block.type === "tool_call" && (block as WikiToolCall).id === toolCallId) {
          return (block as WikiToolCall).name;
        }
      }
    }
    // Fallback: use the toolCallId itself as the name (Gemini will likely error,
    // but this prevents silent data loss)
    return toolCallId;
  }

  private errorResult(model: string, err: unknown): PromptResult {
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

// ---------------------------------------------------------------------------
// Model capability helpers
// ---------------------------------------------------------------------------

/**
 * Returns true when the Gemini model ID suggests vision (image input) support.
 *
 * All Gemini models except text-embedding variants accept images.
 */
function geminiSupportsVision(id: string): boolean {
  return !id.includes("embedding") && !id.includes("aqa");
}

/**
 * Returns true when the Gemini model ID suggests thinking/reasoning support.
 *
 * Gemini 2.5 and later models support thinkingConfig.
 */
function geminiSupportsReasoning(id: string): boolean {
  return /gemini-2\.[5-9]/.test(id) || /gemini-[3-9]/.test(id);
}
