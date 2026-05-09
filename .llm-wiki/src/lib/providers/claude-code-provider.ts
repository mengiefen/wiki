/**
 * WikiLLMProvider backed by the Claude Code Agent SDK
 * (@anthropic-ai/claude-agent-sdk v0.2.x).
 *
 * Unlike direct Anthropic API providers, this provider drives the Claude Code
 * agentic loop — giving the model access to file tools, shell, search, etc.
 * Ideal for code-centric wiki queries, refactoring tasks, and deep analysis.
 *
 * Capabilities:
 *   - streaming:    true  — yields text_delta events as assistant turns arrive
 *   - tools:        false — Claude Code manages its own tool set (Read, Edit, Bash…)
 *   - thinking:     false — not exposed through the Agent SDK message stream
 *   - vision:       false — not wired in this phase
 *   - modelListing: false — SDK does not expose model listing
 *   - caching:      false — managed internally by the SDK
 *
 * Multi-turn context: the PromptContext message history is folded into a
 * single formatted prompt string per invocation. For true session continuity,
 * store the session_id from the result metadata and pass it as
 * options.metadata.sessionId on the next call — the provider will forward it
 * as the `resume` option.
 *
 * Model resolution order:
 *   1. options.model  (per-call override via PromptCallOptions)
 *   2. ClaudeCodeProviderOptions.model  (from wiki.config.json llm.model)
 *   3. DEFAULT_MODEL ("claude-sonnet-4-5")
 *
 * Requires the Claude Code CLI to be installed and authenticated
 * (`npm install -g @anthropic-ai/claude-code` + `claude login`).
 */

import type {
  PromptCallOptions,
  PromptContentBlock,
  PromptContext,
  PromptMessage,
  PromptResult,
  PromptStreamEvent,
  WikiLLMProvider,
  WikiProviderCapabilities,
  WikiToolCall,
} from "../llm-provider.js";
import { WikiProviderError } from "../llm-provider.js";
import { existsSync, readFileSync } from "node:fs";
import { capBytes } from "../utils/truncate.js";
import { searchAutoMemory } from "../utils/auto-memory.js";
import { readResumeSnapshot } from "../compile-session.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PROVIDER_NAME = "claude_code";
const DEFAULT_MODEL = "claude-sonnet-4-5";

// ---------------------------------------------------------------------------
// Minimal SDK shapes (injectable for tests — mirrors sdk.d.ts)
// ---------------------------------------------------------------------------

/** A content block inside an assistant BetaMessage. */
export interface ClaudeCodeContentBlock {
  type: "text" | "tool_use" | "thinking" | string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  signature?: string;
}

/** SDKAssistantMessage — the assistant's response turn. */
export interface ClaudeCodeAssistantMessage {
  type: "assistant";
  message?: {
    content?: ClaudeCodeContentBlock[];
  };
  error?: string;
  session_id?: string;
}

/** SDKResultSuccess — final success result. */
export interface ClaudeCodeResultSuccess {
  type: "result";
  subtype: "success";
  is_error: false;
  result: string;
  session_id: string;
  total_cost_usd: number;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
  duration_ms?: number;
  num_turns?: number;
}

/** SDKResultError — final error result. */
export interface ClaudeCodeResultError {
  type: "result";
  subtype: "error_during_execution" | "error_max_turns" | "error_max_budget_usd" | string;
  is_error: true;
  session_id: string;
  total_cost_usd: number;
  errors: string[];
  duration_ms?: number;
}

export type ClaudeCodeResultMessage = ClaudeCodeResultSuccess | ClaudeCodeResultError;

export type ClaudeCodeSDKMessage =
  | ClaudeCodeAssistantMessage
  | ClaudeCodeResultMessage
  | { type: string; [key: string]: unknown };

// ---------------------------------------------------------------------------
// MCP server config types (mirror sdk.d.ts McpServerConfig union)
// ---------------------------------------------------------------------------

/** Stdio/process-based MCP server — equivalent to SDK McpStdioServerConfig. */
export interface ClaudeCodeMcpStdioConfig {
  type?: "stdio";
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

/** SSE-based remote MCP server — equivalent to SDK McpSSEServerConfig. */
export interface ClaudeCodeMcpSseConfig {
  type: "sse";
  url: string;
  headers?: Record<string, string>;
}

/** HTTP-based remote MCP server — equivalent to SDK McpHttpServerConfig. */
export interface ClaudeCodeMcpHttpConfig {
  type: "http";
  url: string;
  headers?: Record<string, string>;
}

/**
 * Union of supported MCP server configuration shapes.
 * Keys are server names in `ClaudeCodeProviderOptions.mcpServers`.
 *
 * @example
 * ```typescript
 * mcpServers: {
 *   "my-server": { command: "node", args: ["./server.js"] },
 *   "remote-api": { type: "http", url: "https://api.example.com/mcp" }
 * }
 * ```
 */
export type ClaudeCodeMcpServerConfig =
  | ClaudeCodeMcpStdioConfig
  | ClaudeCodeMcpSseConfig
  | ClaudeCodeMcpHttpConfig;

/** SDK Options shape (subset we use — mirrors sdk.d.ts `Options`). */
export interface ClaudeCodeOptions {
  model?: string;
  systemPrompt?: string | string[];
  permissionMode?: "default" | "acceptEdits" | "bypassPermissions" | "dontAsk" | "plan" | "auto";
  /**
   * Must be `true` when `permissionMode` is `"bypassPermissions"`.
   * Automatically set by ClaudeCodeProvider when bypassPermissions is active.
   */
  allowDangerouslySkipPermissions?: boolean;
  allowedTools?: string[];
  disallowedTools?: string[];
  /**
   * Base set of available built-in tools.
   * Pass `[]` to disable all built-in tools, or a preset object for the
   * default Claude Code tool set.
   */
  tools?: string[] | { type: "preset"; preset: "claude_code" };
  maxTurns?: number;
  cwd?: string;
  resume?: string;
  continue?: boolean;
  abortController?: AbortController;
  env?: Record<string, string | undefined>;
  /**
   * MCP server configurations injected into the Claude Code agent process.
   * Keys are arbitrary server names; values are connection configs.
   */
  mcpServers?: Record<string, ClaudeCodeMcpServerConfig>;
  /**
   * When `true`, `SDKPartialAssistantMessage` events are emitted during
   * streaming, improving streaming fidelity.
   */
  includePartialMessages?: boolean;
  /** Additional directories the agent may access beyond the cwd. */
  additionalDirectories?: string[];
}

// ---------------------------------------------------------------------------
// Injectable client interface (production + test)
// ---------------------------------------------------------------------------

/**
 * Minimal interface around the SDK query function.
 * In tests, provide a fake via `clientFactory`.
 * In production, backed by the real @anthropic-ai/claude-agent-sdk.
 */
export interface ClaudeCodeClientLike {
  query(params: {
    prompt: string;
    options?: ClaudeCodeOptions;
  }): AsyncIterable<ClaudeCodeSDKMessage>;
}

// ---------------------------------------------------------------------------
// Provider options
// ---------------------------------------------------------------------------

export interface ClaudeCodeProviderOptions {
  /** Model to use. Defaults to "claude-sonnet-4-5". */
  model?: string;
  /**
   * Permission mode for tool calls.
   * Defaults to `"bypassPermissions"` for headless/scripted usage.
   * When set to `"bypassPermissions"`, `allowDangerouslySkipPermissions` is
   * automatically forwarded to the SDK (required by the SDK typings).
   */
  permissionMode?: ClaudeCodeOptions["permissionMode"];
  /**
   * Override the automatic `allowDangerouslySkipPermissions` flag.
   * Normally auto-set to `true` when `permissionMode === "bypassPermissions"`.
   * Set to `false` explicitly to prevent this (non-standard usage).
   */
  allowDangerouslySkipPermissions?: boolean;
  /** Working directory for the agent. Defaults to process.cwd(). */
  cwd?: string;
  /** Maximum agentic loop turns. Defaults to 10. */
  maxTurns?: number;
  /** Idle timeout in ms. Used to create an AbortController deadline. */
  timeoutMs?: number;
  /**
   * MCP server configurations injected into the Claude Code agent process.
   *
   * @example
   * ```typescript
   * mcpServers: {
   *   "my-server": { command: "node", args: ["./server.js"] },
   *   "remote":    { type: "http", url: "https://api.example.com/mcp" },
   * }
   * ```
   */
  mcpServers?: Record<string, ClaudeCodeMcpServerConfig>;
  /**
   * Tool names that are auto-allowed without permission prompts.
   * Passed as `allowedTools` to the SDK.
   */
  allowedTools?: string[];
  /**
   * Tool names to remove from the agent context entirely.
   * Passed as `disallowedTools` to the SDK.
   */
  disallowedTools?: string[];
  /**
   * Base set of built-in tools available to the agent.
   * `[]` disables all built-ins; a preset object enables the default set.
   */
  tools?: ClaudeCodeOptions["tools"];
  /** When `true`, enables partial streaming message events from the SDK. */
  includePartialMessages?: boolean;
  /** Additional directories the agent may access beyond the cwd. */
  additionalDirectories?: string[];
  /** Injectable client factory — provide in unit tests to avoid real SDK. */
  clientFactory?: () => Promise<ClaudeCodeClientLike>;
  /**
   * Path to the wiki root directory.
   * When provided, the wiki index, project memory files, and any active compile
   * resume snapshot are prepended to the system prompt on every call.
   */
  wikiRoot?: string;
}

// ---------------------------------------------------------------------------
// Provider implementation
// ---------------------------------------------------------------------------

export class ClaudeCodeProvider implements WikiLLMProvider {
  readonly name = PROVIDER_NAME;

  constructor(private readonly options: ClaudeCodeProviderOptions = {}) {}

  /**
   * Build an optional wiki context block to prepend to every system prompt.
   * Reads the wiki index (capped at 32 KB), auto-memory files, and the
   * compile resume snapshot if a prior session exists.
   */
  private async buildWikiContext(): Promise<string> {
    const wikiRoot = this.options.wikiRoot;
    if (!wikiRoot) return "";

    const indexPath = `${wikiRoot}/knowledge/index.md`;
    if (!existsSync(indexPath)) return "";

    const raw = readFileSync(indexPath, "utf8");
    const index = capBytes(raw, 32 * 1024);

    const memoryResults = searchAutoMemory([""], { projectDir: wikiRoot, limit: 3 });
    const memorySection =
      memoryResults.length > 0
        ? "\n\n=== PROJECT MEMORY ===\n" +
          memoryResults.map((r) => `--- ${r.source} ---\n${r.content}`).join("\n\n") +
          "\n=== END PROJECT MEMORY ==="
        : "";

    const resumeXml = await readResumeSnapshot(wikiRoot);
    const resumeSection = resumeXml
      ? `\n\n=== COMPILE RESUME ===\n${resumeXml}\n=== END COMPILE RESUME ===`
      : "";

    return `=== WIKI INDEX (read-only context) ===\n${index}\n=== END WIKI INDEX ===${memorySection}${resumeSection}`;
  }

  capabilities(): WikiProviderCapabilities {
    return {
      streaming: true,
      tools: true,       // Claude Code surfaces tool_use blocks in assistant turns
      thinking: false,   // Not surfaced through the Agent SDK message stream
      vision: false,
      modelListing: false,
      caching: false,
    };
  }

  async complete(context: PromptContext, callOpts: PromptCallOptions = {}): Promise<PromptResult> {
    const model = callOpts.model ?? this.options.model ?? DEFAULT_MODEL;

    try {
      const client = await this.getClient();
      const wikiContext = await this.buildWikiContext();
      const enrichedContext = wikiContext
        ? { ...context, systemPrompt: wikiContext + (context.systemPrompt ? `\n\n${context.systemPrompt}` : "") }
        : context;
      const { prompt, sdkOptions } = this.buildQuery(enrichedContext, callOpts, model);
      const textParts: string[] = [];
      const toolCalls: WikiToolCall[] = [];
      let resultMsg: ClaudeCodeResultMessage | null = null;

      for await (const msg of client.query({ prompt, options: sdkOptions })) {
        if (msg.type === "assistant") {
          const a = msg as ClaudeCodeAssistantMessage;
          if (a.error) {
            return this.errorResult(model, `[${a.error}] assistant error`);
          }
          for (const block of a.message?.content ?? []) {
            if (block.type === "text" && block.text) {
              textParts.push(block.text);
            } else if (block.type === "tool_use") {
              toolCalls.push({
                type: "tool_call",
                id: block.id ?? "",
                name: block.name ?? "",
                arguments: block.input ?? {},
              });
            }
          }
        } else if (msg.type === "result") {
          resultMsg = msg as ClaudeCodeResultMessage;
        }
      }

      return this.buildFinalResult(model, textParts, toolCalls, resultMsg);
    } catch (err) {
      return this.errorResult(model, err instanceof Error ? err.message : String(err));
    }
  }

  async *stream(
    context: PromptContext,
    callOpts: PromptCallOptions = {},
  ): AsyncGenerator<PromptStreamEvent, PromptResult> {
    const model = callOpts.model ?? this.options.model ?? DEFAULT_MODEL;
    const partial: Partial<PromptResult> = {
      provider: this.name,
      model,
      content: [],
      text: "",
    };

    yield { type: "start", partial };

    try {
      const client = await this.getClient();
      const wikiContext = await this.buildWikiContext();
      const enrichedContext = wikiContext
        ? { ...context, systemPrompt: wikiContext + (context.systemPrompt ? `\n\n${context.systemPrompt}` : "") }
        : context;
      const { prompt, sdkOptions } = this.buildQuery(enrichedContext, callOpts, model);
      const textParts: string[] = [];
      const toolCalls: WikiToolCall[] = [];
      let contentIndex = 0;
      let resultMsg: ClaudeCodeResultMessage | null = null;

      for await (const msg of client.query({ prompt, options: sdkOptions })) {
        if (msg.type === "assistant") {
          const a = msg as ClaudeCodeAssistantMessage;
          if (a.error) {
            const err = this.errorResult(model, `[${a.error}] assistant error`);
            yield { type: "error", result: err };
            return err;
          }
          for (const block of a.message?.content ?? []) {
            if (block.type === "text" && block.text) {
              const delta = block.text;
              textParts.push(delta);
              partial.text = textParts.join("");
              yield {
                type: "text_delta",
                contentIndex,
                delta,
                partial: { ...partial },
              };
              contentIndex++;
            } else if (block.type === "tool_use") {
              const tc: WikiToolCall = {
                type: "tool_call",
                id: block.id ?? "",
                name: block.name ?? "",
                arguments: block.input ?? {},
              };
              toolCalls.push(tc);
              yield {
                type: "tool_call_done",
                contentIndex,
                toolCall: tc,
                partial: { ...partial },
              };
              contentIndex++;
            }
          }
        } else if (msg.type === "result") {
          resultMsg = msg as ClaudeCodeResultMessage;
        }
      }

      const result = this.buildFinalResult(model, textParts, toolCalls, resultMsg);
      if (result.stopReason === "error") {
        yield { type: "error", result };
        return result;
      }
      yield { type: "done", result };
      return result;
    } catch (err) {
      const result = this.errorResult(
        model,
        err instanceof Error ? err.message : String(err),
      );
      yield { type: "error", result };
      return result;
    }
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private async getClient(): Promise<ClaudeCodeClientLike> {
    if (this.options.clientFactory) {
      return this.options.clientFactory();
    }
    return this.createRealClient();
  }

  private async createRealClient(): Promise<ClaudeCodeClientLike> {
    let sdk: { query: (p: { prompt: string; options?: ClaudeCodeOptions }) => AsyncIterable<ClaudeCodeSDKMessage> };
    try {
      sdk = await import("@anthropic-ai/claude-agent-sdk") as typeof sdk;
    } catch (err) {
      throw new WikiProviderError(
        this.name,
        "Failed to load @anthropic-ai/claude-agent-sdk. " +
          "Install it with: npm install @anthropic-ai/claude-agent-sdk",
        err,
      );
    }
    return { query: (params) => sdk.query(params) };
  }

  /**
   * Build the prompt string and SDK options from a PromptContext.
   *
   * C1 safety: when `permissionMode` is `"bypassPermissions"`, automatically
   * sets `allowDangerouslySkipPermissions: true` (required by the SDK) unless
   * the provider option is explicitly `false`.
   */
  private buildQuery(
    context: PromptContext,
    callOpts: PromptCallOptions,
    model: string,
  ): { prompt: string; sdkOptions: ClaudeCodeOptions } {
    const prompt = this.buildPromptString(context.messages);
    const permMode = this.options.permissionMode ?? "bypassPermissions";

    const sdkOptions: ClaudeCodeOptions = {
      model,
      permissionMode: permMode,
      maxTurns: this.options.maxTurns ?? 10,
      cwd: this.options.cwd ?? process.cwd(),
    };

    // C1: bypassPermissions requires allowDangerouslySkipPermissions
    if (
      permMode === "bypassPermissions" &&
      this.options.allowDangerouslySkipPermissions !== false
    ) {
      sdkOptions.allowDangerouslySkipPermissions = true;
    } else if (this.options.allowDangerouslySkipPermissions === true) {
      sdkOptions.allowDangerouslySkipPermissions = true;
    }

    if (context.systemPrompt) {
      sdkOptions.systemPrompt = context.systemPrompt;
    }

    if (this.options.mcpServers) {
      sdkOptions.mcpServers = this.options.mcpServers;
    }

    if (this.options.allowedTools?.length) {
      sdkOptions.allowedTools = this.options.allowedTools;
    }

    if (this.options.disallowedTools?.length) {
      sdkOptions.disallowedTools = this.options.disallowedTools;
    }

    if (this.options.tools !== undefined) {
      sdkOptions.tools = this.options.tools;
    }

    if (this.options.includePartialMessages !== undefined) {
      sdkOptions.includePartialMessages = this.options.includePartialMessages;
    }

    if (this.options.additionalDirectories?.length) {
      sdkOptions.additionalDirectories = this.options.additionalDirectories;
    }

    // Resume session if caller stored session_id in metadata
    const sessionId = callOpts.metadata?.sessionId;
    if (typeof sessionId === "string") {
      sdkOptions.resume = sessionId;
    }

    // Wire up AbortController from timeout
    const timeoutMs = callOpts.timeoutMs ?? this.options.timeoutMs;
    if (timeoutMs) {
      const ac = new AbortController();
      setTimeout(() => ac.abort(), timeoutMs);
      sdkOptions.abortController = ac;
    } else if (callOpts.signal) {
      const ac = new AbortController();
      callOpts.signal.addEventListener("abort", () => ac.abort());
      sdkOptions.abortController = ac;
    }

    return { prompt, sdkOptions };
  }

  /**
   * Collapse PromptMessage[] into a single prompt string.
   * For single-message contexts the raw content is used as-is.
   * For multi-turn history, messages are prefixed with "Human:" / "Assistant:".
   */
  private buildPromptString(messages: PromptMessage[]): string {
    if (messages.length === 0) return "";

    if (messages.length === 1) {
      const msg = messages[0];
      return typeof msg.content === "string"
        ? msg.content
        : this.extractText(msg.content as Array<{ type: string; text?: string }>);
    }

    return messages
      .map((msg) => {
        const label = msg.role === "user" ? "Human" : "Assistant";
        const text =
          typeof msg.content === "string"
            ? msg.content
            : this.extractText(msg.content as Array<{ type: string; text?: string }>);
        return `${label}: ${text}`;
      })
      .join("\n\n");
  }

  private extractText(blocks: Array<{ type: string; text?: string }>): string {
    return blocks
      .filter((b) => b.type === "text" && b.text)
      .map((b) => b.text!)
      .join("");
  }

  private buildFinalResult(
    model: string,
    textParts: string[],
    toolCalls: WikiToolCall[],
    resultMsg: ClaudeCodeResultMessage | null,
  ): PromptResult {
    if (!resultMsg) {
      return this.errorResult(model, "Agent completed without a result message");
    }

    if (resultMsg.is_error) {
      const errMsg = (resultMsg as ClaudeCodeResultError).errors?.join("; ") ?? resultMsg.subtype;
      return this.errorResult(model, errMsg);
    }

    const success = resultMsg as ClaudeCodeResultSuccess;
    const text = success.result || textParts.join("");
    const u = success.usage;

    const content: PromptContentBlock[] = text ? [{ type: "text", text }] : [];
    for (const tc of toolCalls) content.push(tc);

    return {
      text,
      content,
      stopReason: "stop",
      provider: this.name,
      model,
      timestamp: Date.now(),
      usage: u
        ? {
            input: u.input_tokens,
            output: u.output_tokens,
            cacheRead: u.cache_read_input_tokens,
            cacheWrite: u.cache_creation_input_tokens,
            totalTokens: u.input_tokens + u.output_tokens,
            cost: { input: 0, output: 0, total: success.total_cost_usd },
          }
        : undefined,
    };
  }

  private errorResult(model: string, message: string): PromptResult {
    return {
      text: "",
      content: [],
      stopReason: "error",
      provider: this.name,
      model,
      timestamp: Date.now(),
      errorMessage: message,
    };
  }
}
