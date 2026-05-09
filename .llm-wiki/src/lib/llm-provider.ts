/**
 * Core LLM abstraction for the wiki system.
 *
 * All LLM calls in flush / compile / query / learn flow through a WikiLLMProvider.
 * The interface covers everything modern LLM APIs expose: multi-turn context,
 * tool use, vision (image input), reasoning/thinking blocks, typed streaming
 * events, usage + cost tracking, capabilities introspection, and model listing.
 *
 * CopilotProvider is the Phase 1 implementation. Additional providers are added
 * in later phases by implementing WikiLLMProvider and registering in provider-factory.ts.
 */

// ---------------------------------------------------------------------------
// Content block types
// ---------------------------------------------------------------------------

/** Plain text content, possibly with an opaque provider signature. */
export interface PromptTextBlock {
  type: "text";
  text: string;
}

/**
 * Reasoning / chain-of-thought block emitted by providers that support
 * explicit thinking (Anthropic extended thinking, o1-style, etc.).
 * When `redacted` is true the provider withheld the content for safety
 * reasons; `signature` carries the opaque payload needed for multi-turn
 * continuity.
 */
export interface PromptThinkingBlock {
  type: "thinking";
  thinking: string;
  redacted?: boolean;
  signature?: string;
}

/**
 * Base64-encoded image sent as part of a user message (vision providers).
 * `mimeType` must be a valid image MIME type such as "image/jpeg".
 */
export interface PromptImageBlock {
  type: "image";
  data: string;
  mimeType: string;
}

/** A tool invocation requested by the assistant in its response. */
export interface WikiToolCall {
  type: "tool_call";
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

/**
 * The result of executing a tool — included in the next user turn.
 * `content` may be text or multiple text blocks; `isError` signals that
 * the tool execution failed (providers may treat errors differently).
 */
export interface WikiToolResult {
  type: "tool_result";
  toolCallId: string;
  content: string | PromptTextBlock[];
  isError?: boolean;
}

/** Union of all content blocks that can appear in an assistant response. */
export type PromptContentBlock =
  | PromptTextBlock
  | PromptThinkingBlock
  | PromptImageBlock
  | WikiToolCall;

// ---------------------------------------------------------------------------
// Message types
// ---------------------------------------------------------------------------

/** A message from the human turn. Content may be text or rich blocks. */
export interface PromptUserMessage {
  role: "user";
  content: string | (PromptTextBlock | PromptImageBlock | WikiToolResult)[];
  timestamp?: number;
}

/** A message previously returned by the assistant (for multi-turn history). */
export interface PromptAssistantMessage {
  role: "assistant";
  content: string | PromptContentBlock[];
  timestamp?: number;
}

export type PromptMessage = PromptUserMessage | PromptAssistantMessage;

// ---------------------------------------------------------------------------
// Tool definition
// ---------------------------------------------------------------------------

/**
 * A schema-only tool definition. `parameters` is a JSON Schema object describing
 * the arguments the LLM must supply.
 *
 * ## Tool integration categories
 *
 * There are three distinct categories of tool integration used by the providers
 * in this library. **Do not mix them:**
 *
 * 1. **Schema-only function calling** — `WikiTool` (this type). The model sees
 *    the tool schema, may return a `WikiToolCall` in its response, and the
 *    *caller* is responsible for executing the tool and providing results in
 *    subsequent turns. Use `PromptContext.tools: WikiTool[]` for this.
 *
 * 2. **Client-executable tools** — provider-specific options that include
 *    an executable `handler` function. Example: Copilot SDK's `defineTool(name,
 *    { handler })`. These **cannot** be created from `WikiTool` alone because
 *    `WikiTool` carries no execution logic. Providers that support this category
 *    expose their own option (e.g. `CopilotProviderOptions.tools`).
 *
 * 3. **Provider-managed tools** — tools executed entirely inside the agent's
 *    own runtime (e.g. Gemini CLI's built-in bash/edit tools, Pi's built-in
 *    read/bash/edit tools, Claude's `mcpServers`). These are configured via
 *    provider-specific options and are invisible to `PromptContext.tools`.
 *
 * When `capabilities().tools === true`, the provider can surface tool calls
 * (category 1 or 2) as `WikiToolCall` blocks in `PromptResult.content`.
 */
export interface WikiTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Prompt context
// ---------------------------------------------------------------------------

/**
 * Full context passed to a provider call.
 * - `systemPrompt` — prepended as a system instruction.
 * - `messages`     — conversation history; at minimum one user message.
 * - `tools`        — optional list of tools the LLM may invoke.
 */
export interface PromptContext {
  systemPrompt?: string;
  messages: PromptMessage[];
  tools?: WikiTool[];
}

// ---------------------------------------------------------------------------
// Call options
// ---------------------------------------------------------------------------

/** Thinking / reasoning depth hint for providers that support it. */
export type ThinkingLevel = "low" | "medium" | "high";

/**
 * Per-call options forwarded to the underlying SDK.
 * Unknown options are silently ignored by providers that don't support them.
 */
export interface PromptCallOptions {
  /** Override the provider default model for this call. */
  model?: string;
  /** Idle timeout in milliseconds. Provider default applies when omitted. */
  timeoutMs?: number;
  temperature?: number;
  maxTokens?: number;
  /** Cooperative cancellation signal. */
  signal?: AbortSignal;
  /**
   * Enable chain-of-thought reasoning and optionally set the depth.
   * `true` uses the provider default depth.
   */
  thinking?: boolean | ThinkingLevel;
  /** Prompt caching preference. Ignored by providers that don't support caching. */
  cacheHint?: "none" | "short" | "long";
  /** Maximum client-side retry attempts (provider default when omitted). */
  maxRetries?: number;
  /** Extra HTTP headers merged with provider defaults. */
  headers?: Record<string, string>;
  /** Arbitrary provider-specific metadata (e.g. Anthropic `user_id`). */
  metadata?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Usage & cost
// ---------------------------------------------------------------------------

export interface PromptUsage {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  totalTokens: number;
  cost?: {
    input: number;
    output: number;
    cacheRead?: number;
    cacheWrite?: number;
    total: number;
  };
}

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------

export type PromptStopReason = "stop" | "length" | "tool_use" | "error" | "aborted";

/**
 * The completed result of a provider call.
 *
 * - `text`        — convenience field: full concatenated text from all text blocks.
 * - `content`     — structured blocks (text, thinking, tool_calls, images).
 * - `stopReason`  — why the model stopped generating.
 * - `provider`    — name of the provider that produced this result.
 * - `model`       — actual model used (may differ from requested, e.g. auto-routing).
 * - `usage`       — token counts and optional cost breakdown.
 * - `timestamp`   — Unix ms when the call completed.
 * - `errorMessage`— set when stopReason === "error".
 */
export interface PromptResult {
  text: string;
  content: PromptContentBlock[];
  stopReason: PromptStopReason;
  provider: string;
  model?: string;
  usage?: PromptUsage;
  timestamp: number;
  errorMessage?: string;
}

// ---------------------------------------------------------------------------
// Streaming events
// ---------------------------------------------------------------------------

/**
 * Typed event protocol for stream().
 *
 * Streams emit "start" first, then a series of delta events, and terminate
 * with either "done" (success) or "error" (failure). Providers that don't
 * support streaming must emit a single "done" or "error" event.
 */
export type PromptStreamEvent =
  | { type: "start"; partial: Partial<PromptResult> }
  | { type: "text_delta"; contentIndex: number; delta: string; partial: Partial<PromptResult> }
  | { type: "thinking_delta"; contentIndex: number; delta: string; partial: Partial<PromptResult> }
  | { type: "tool_call_delta"; contentIndex: number; delta: string; partial: Partial<PromptResult> }
  | { type: "tool_call_done"; contentIndex: number; toolCall: WikiToolCall; partial: Partial<PromptResult> }
  | { type: "done"; result: PromptResult }
  | { type: "error"; result: PromptResult };

// ---------------------------------------------------------------------------
// Capabilities & model info
// ---------------------------------------------------------------------------

/**
 * What a particular provider instance supports.
 * Check before calling optional features to avoid surprising errors.
 */
export interface WikiProviderCapabilities {
  /** Provider supports stream() with delta events (not just fallback). */
  streaming: boolean;
  /** Provider can accept tools in PromptContext and return WikiToolCall blocks. */
  tools: boolean;
  /** Provider emits PromptThinkingBlock in its responses. */
  thinking: boolean;
  /** Provider accepts PromptImageBlock in user messages. */
  vision: boolean;
  /** Provider implements listModels(). */
  modelListing: boolean;
  /** Provider supports prompt caching (cacheHint option is meaningful). */
  caching: boolean;
}

export interface WikiModelInfo {
  id: string;
  name: string;
  contextWindow?: number;
  maxTokens?: number;
  /** Input modalities this model accepts. */
  input?: ("text" | "image")[];
  /** Whether this model supports chain-of-thought reasoning. */
  reasoning?: boolean;
}

// ---------------------------------------------------------------------------
// Provider interface
// ---------------------------------------------------------------------------

/**
 * Contract every LLM provider must implement.
 *
 * Required:
 * - `name`          — stable provider identifier.
 * - `capabilities()`— declare which optional features are active.
 * - `complete()`    — non-streaming completion (always supported).
 * - `stream()`      — event-based streaming; if unsupported, yield a single
 *                     "done" or "error" event wrapping complete().
 *
 * Optional (implement when capabilities().modelListing === true):
 * - `listModels()`  — enumerate available models.
 */
export interface WikiLLMProvider {
  /** Stable identifier: "copilot" | "openai" | "anthropic" | "ollama" | "llama_cpp" */
  readonly name: string;

  /** Declare which features this instance supports before callers opt in. */
  capabilities(): WikiProviderCapabilities;

  /**
   * Non-streaming completion. Always supported.
   * Errors are encoded in PromptResult (stopReason "error") — never thrown.
   */
  complete(context: PromptContext, options?: PromptCallOptions): Promise<PromptResult>;

  /**
   * Event-based streaming. Yields PromptStreamEvent objects and resolves to
   * the final PromptResult. Providers that don't support streaming must fall
   * back to complete() and emit start → done in sequence.
   */
  stream(
    context: PromptContext,
    options?: PromptCallOptions,
  ): AsyncGenerator<PromptStreamEvent, PromptResult>;

  /**
   * List available models. Only call when capabilities().modelListing === true.
   * Throws WikiProviderError when not supported.
   */
  listModels?(): Promise<WikiModelInfo[]>;
}

// ---------------------------------------------------------------------------
// Error
// ---------------------------------------------------------------------------

/**
 * Typed error for provider-level failures: unknown provider name, auth
 * failures, missing capabilities, configuration errors. Carries `providerName`
 * for programmatic dispatch and preserves the original SDK `cause`.
 */
export class WikiProviderError extends Error {
  constructor(
    public readonly providerName: string,
    message: string,
    public readonly cause?: unknown,
  ) {
    super(`[${providerName}] ${message}`);
    this.name = "WikiProviderError";
  }
}

// ---------------------------------------------------------------------------
// Script convenience adapter
// ---------------------------------------------------------------------------

/**
 * Wraps a WikiLLMProvider into the `(prompt: string) => Promise<string>`
 * signature that flush / compile / query scripts inject via `runPrompt?:`.
 *
 * Throws WikiProviderError when the provider returns stopReason "error".
 */
export async function runPrompt(
  provider: WikiLLMProvider,
  prompt: string,
  options?: PromptCallOptions,
): Promise<string> {
  const result = await provider.complete(
    { messages: [{ role: "user", content: prompt }] },
    options,
  );
  if (result.stopReason === "error") {
    throw new WikiProviderError(provider.name, result.errorMessage ?? "unknown error");
  }
  return result.text;
}
