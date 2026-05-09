import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CopilotClient, approveAll } from "@github/copilot-sdk";
import { capBytes } from "../utils/truncate.js";
import { searchAutoMemory } from "../utils/auto-memory.js";
import { readResumeSnapshot } from "../compile-session.js";
import type {
  PromptCallOptions,
  PromptContentBlock,
  PromptContext,
  PromptResult,
  PromptStreamEvent,
  WikiLLMProvider,
  WikiModelInfo,
  WikiProviderCapabilities,
  WikiToolCall,
} from "../llm-provider.js";
import { WikiProviderError } from "../llm-provider.js";

/**
 * Minimal subset of the SDK client surface that CopilotProvider depends on.
 *
 * Only the fields we actually call are listed here so tests can substitute a
 * fake without depending on the full SDK shape. This interface lives here —
 * not in copilot.ts — because CopilotProvider is the canonical SDK boundary.
 */
export interface CopilotClientLike {
  start(): Promise<unknown>;
  stop(): Promise<unknown>;
  listModels?(): Promise<
    Array<{
      id: string;
      name: string;
      supports?: { vision?: boolean; reasoningEffort?: boolean };
      limits?: { max_context_window_tokens?: number };
    }>
  >;
  createSession(config: CopilotSessionConfig): Promise<CopilotSessionLike>;
}

/**
 * Stdio (local process) MCP server config — mirrors MCPStdioServerConfig.
 */
export interface CopilotMCPStdioConfig {
  type?: "local" | "stdio";
  command: string;
  args: string[];
  env?: Record<string, string>;
  cwd?: string;
  /** Tool allow-list for this server. `["*"]` enables all, `[]` disables all. */
  tools?: string[];
  /** Request timeout for this server in milliseconds. */
  timeout?: number;
}

/**
 * Remote HTTP/SSE MCP server config — mirrors MCPHTTPServerConfig.
 */
export interface CopilotMCPHTTPConfig {
  type: "http" | "sse";
  url: string;
  headers?: Record<string, string>;
  /** Tool allow-list for this server. `["*"]` enables all, `[]` disables all. */
  tools?: string[];
  /** Request timeout for this server in milliseconds. */
  timeout?: number;
}

/**
 * Union of supported Copilot MCP server configurations.
 * Keys are server names in `CopilotProviderOptions.mcpServers`.
 *
 * MCP servers are injected at `SessionConfig.mcpServers` and the agent can
 * call their tools automatically without client-side handlers.
 *
 * @example
 * ```typescript
 * mcpServers: {
 *   "docs": { type: "stdio", command: "node", args: ["./mcp-docs.js"] },
 *   "api":  { type: "http", url: "https://api.example.com/mcp" },
 * }
 * ```
 */
export type CopilotMCPServerConfig = CopilotMCPStdioConfig | CopilotMCPHTTPConfig;

/**
 * Session config passed to `CopilotClientLike.createSession()`.
 * Mirrors the real SDK's `SessionConfig` — only the subset we expose.
 */
export interface CopilotSessionConfig {
  onPermissionRequest: typeof approveAll;
  model?: string;
  /** Allow-list of built-in tool names. Overrides `excludedTools`. */
  availableTools?: string[];
  /** Deny-list of built-in tool names. Ignored when `availableTools` is set. */
  excludedTools?: string[];
  /**
   * MCP server configurations injected into the session.
   * The agent can call their tools without client-side handlers.
   */
  mcpServers?: Record<string, CopilotMCPServerConfig>;
  /** Working directory for tool operations. Defaults to process.cwd(). */
  workingDirectory?: string;
  /**
   * When `true`, auto-discovers `.mcp.json` / `.vscode/mcp.json` from the
   * working directory and merges with `mcpServers`.
   */
  enableConfigDiscovery?: boolean;
  /** Skill directories to load built-in skills from. */
  skillDirectories?: string[];
  /** Enable native streaming; session emits `assistant.message_delta` events. */
  streaming?: boolean;
  hooks?: {
    onSessionStart?: (
      input: { source: string; cwd: string; timestamp: number },
      invocation: { sessionId: string },
    ) => Promise<{ additionalContext?: string } | null>;
    onSessionEnd?: (
      input: {
        reason: string;
        finalMessage?: string;
        error?: string;
        timestamp: number;
      },
      invocation: { sessionId: string },
    ) => Promise<void | null>;
  };
}

/**
 * Session returned by `createSession()`. Exposes the full interaction
 * surface including optional native streaming via `send()` + `on()`.
 *
 * Integration modes:
 * - **`sendAndWait()`** — single-shot, returns the final assistant message
 * - **`send()` + `on()`** — event-driven; subscribe to streaming events then
 *   call `send()`. Use `"assistant.message_delta"` for text chunks,
 *   `"external_tool.requested"` for client-side tool calls,
 *   and `"session.idle"` (or `"assistant.turn_end"`) for completion.
 */
export interface CopilotSessionLike {
  sendAndWait(
    opts: { prompt: string },
    timeout?: number,
  ): Promise<{ data: { content: string } } | null>;
  /**
   * Send a prompt asynchronously without waiting for a response.
   * Use together with `on()` to consume streaming events.
   * Optional: only available when `streaming: true` was set in session config.
   */
  send?: (opts: { prompt: string }) => Promise<string>;
  /**
   * Subscribe to a named session event. Returns an unsubscribe function.
   * Optional: only available when `streaming: true` was set in session config.
   *
   * Key event types:
   * - `"assistant.message_delta"` — incremental text chunk (`data.deltaContent`)
   * - `"external_tool.requested"` — client-side tool invocation (`data.toolName`, `data.toolCallId`, `data.arguments`)
   * - `"session.idle"` — session has finished processing
   * - `"assistant.turn_end"` — assistant turn completed
   */
  on?: (
    eventType: string,
    handler: (event: { type: string; data?: Record<string, unknown> }) => void,
  ) => () => void;
  disconnect(): Promise<unknown>;
}

export interface CopilotProviderOptions {
  /** Optional factory used by tests to inject a fake client. */
  clientFactory?: () => CopilotClientLike;
  /**
   * If provided, the wiki root directory. Used by the `onSessionStart` hook to
   * inject `knowledge/index.md` as additional context so every headless session
   * is automatically wiki-aware.
   */
  wikiRoot?: string;
  /**
   * Allow-list of built-in tool names. When set, only these tools are
   * available in the session. Overrides `excludedTools`.
   *
   * @example `availableTools: ["GitHub_CreateFile", "GitHub_UpdateFile"]`
   */
  availableTools?: string[];
  /**
   * Deny-list of built-in tool names. All other tools remain available.
   * Ignored when `availableTools` is set.
   */
  excludedTools?: string[];
  /**
   * MCP server configurations injected into every session.
   *
   * These are provider-managed tools — the Copilot agent runtime calls them
   * directly. No client-side handler is needed.
   *
   * @example
   * ```typescript
   * mcpServers: {
   *   "docs": { type: "stdio", command: "node", args: ["./mcp-docs.js"] },
   * }
   * ```
   */
  mcpServers?: Record<string, CopilotMCPServerConfig>;
  /**
   * Working directory for the session. Tool operations are relative to this.
   * Defaults to `process.cwd()`.
   */
  workingDirectory?: string;
  /**
   * When `true`, auto-discovers `.mcp.json` / `.vscode/mcp.json` from the
   * working directory and merges with `mcpServers`.
   */
  enableConfigDiscovery?: boolean;
  /**
   * Skill directories for loading built-in skills at session start.
   */
  skillDirectories?: string[];
}

/**
 * WikiLLMProvider backed by @github/copilot-sdk.
 *
 * Opens a short-lived headless session per `complete()` call, sends the last
 * user message as the prompt, and returns the assistant content. The SDK client
 * is always stopped — even on errors — because errors are encoded in
 * PromptResult rather than thrown.
 *
 * `stream()` uses native streaming when `session.send()` and `session.on()` are
 * available (SDK ≥ 0.3.0 with `streaming: true`), falling back to
 * `complete()`-based emission otherwise.
 *
 * `listModels()` delegates to `client.listModels()` when available.
 */
export class CopilotProvider implements WikiLLMProvider {
  readonly name = "copilot";

  private readonly clientFactory: () => CopilotClientLike;
  private readonly wikiRoot: string | undefined;
  private readonly availableTools: string[] | undefined;
  private readonly excludedTools: string[] | undefined;
  private readonly mcpServers: Record<string, CopilotMCPServerConfig> | undefined;
  private readonly workingDirectory: string | undefined;
  private readonly enableConfigDiscovery: boolean | undefined;
  private readonly skillDirectories: string[] | undefined;

  constructor(options: CopilotProviderOptions = {}) {
    this.clientFactory =
      options.clientFactory ?? (() => new CopilotClient() as unknown as CopilotClientLike);
    this.wikiRoot = options.wikiRoot;
    this.availableTools = options.availableTools;
    this.excludedTools = options.excludedTools;
    this.mcpServers = options.mcpServers;
    this.workingDirectory = options.workingDirectory;
    this.enableConfigDiscovery = options.enableConfigDiscovery;
    this.skillDirectories = options.skillDirectories;
  }

  capabilities(): WikiProviderCapabilities {
    return {
      streaming: true,
      tools: false,
      thinking: false,
      vision: false,
      modelListing: true,
      caching: false,
    };
  }

  async complete(context: PromptContext, options: PromptCallOptions = {}): Promise<PromptResult> {
    const prompt = this.extractPrompt(context);
    const client = this.clientFactory();

    await client.start();
    try {
      const sessionConfig = this.buildSessionConfig(options);

      const session = await client.createSession(sessionConfig);

      try {
        const response = await session.sendAndWait(
          { prompt },
          options.timeoutMs ?? 300_000,
        );
        const text = response?.data.content ?? "";
        return {
          text,
          content: text ? [{ type: "text", text }] : [],
          stopReason: "stop",
          provider: this.name,
          model: options.model,
          timestamp: Date.now(),
        };
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        return {
          text: "",
          content: [],
          stopReason: "error",
          provider: this.name,
          model: options.model,
          timestamp: Date.now(),
          errorMessage,
        };
      } finally {
        await session.disconnect();
      }
    } finally {
      await client.stop();
    }
  }

  stream(
    context: PromptContext,
    options?: PromptCallOptions,
  ): AsyncGenerator<PromptStreamEvent, PromptResult> {
    const self = this;
    return (async function* (): AsyncGenerator<PromptStreamEvent, PromptResult> {
      yield { type: "start", partial: { provider: self.name } };

      const prompt = self.extractPrompt(context);
      const client = self.clientFactory();
      await client.start();

      try {
        const sessionConfig = self.buildSessionConfig(options ?? {}, true);
        const session = await client.createSession(sessionConfig);

        try {
          // Native streaming path — available when SDK exposes send() + on()
          if (session.send && session.on) {
            const result = yield* self.streamNative(session, prompt, options ?? {});
            return result;
          }

          // Fallback: complete()-based emission
          const result = await self.complete(context, options);
          if (result.stopReason === "error") {
            yield { type: "error", result };
            return result;
          }
          if (result.text) {
            yield {
              type: "text_delta",
              contentIndex: 0,
              delta: result.text,
              partial: { text: result.text, provider: self.name },
            };
          }
          yield { type: "done", result };
          return result;
        } finally {
          await session.disconnect();
        }
      } finally {
        await client.stop();
      }
    })();
  }

  async listModels(): Promise<WikiModelInfo[]> {
    const client = this.clientFactory();
    await client.start();
    try {
      if (!client.listModels) {
        throw new WikiProviderError(
          this.name,
          "listModels is not supported by this Copilot client version",
        );
      }
      const sdkModels = await client.listModels();
      return sdkModels.map((m) => ({
        id: m.id,
        name: m.name,
        contextWindow: m.limits?.max_context_window_tokens,
        input: m.supports?.vision ? ["text", "image"] : ["text"],
        reasoning: m.supports?.reasoningEffort ?? false,
      }));
    } finally {
      await client.stop();
    }
  }

  /**
   * Native streaming via `session.send()` + `session.on()`.
   *
   * Event model:
   * - `"assistant.message_delta"` → `text_delta` events
   * - `"external_tool.requested"` → `tool_call_done` events (B1)
   * - `"session.idle"` or `"assistant.turn_end"` → signals completion
   */
  private async *streamNative(
    session: CopilotSessionLike,
    prompt: string,
    options: PromptCallOptions,
  ): AsyncGenerator<PromptStreamEvent, PromptResult> {
    type QueueItem =
      | { kind: "text"; delta: string }
      | { kind: "tool"; toolCall: WikiToolCall }
      | { kind: "done" }
      | { kind: "error"; message: string };

    const queue: QueueItem[] = [];
    let notify: (() => void) | null = null;
    let done = false;

    const push = (item: QueueItem): void => {
      queue.push(item);
      notify?.();
      notify = null;
    };
    const wait = (): Promise<void> => new Promise<void>((r) => { notify = r; });

    const unsubs: Array<() => void> = [];

    unsubs.push(
      session.on!("assistant.message_delta", (ev) => {
        const delta = (ev.data?.deltaContent as string | undefined) ?? "";
        if (delta) push({ kind: "text", delta });
      }),
    );

    unsubs.push(
      session.on!("external_tool.requested", (ev) => {
        const d = ev.data ?? {};
        const toolCall: WikiToolCall = {
          type: "tool_call",
          id: (d.toolCallId as string | undefined) ?? (d.requestId as string | undefined) ?? "",
          name: (d.toolName as string | undefined) ?? "",
          arguments: (d.arguments as Record<string, unknown> | undefined) ?? {},
        };
        push({ kind: "tool", toolCall });
      }),
    );

    const onDone = (): void => {
      if (!done) { done = true; push({ kind: "done" }); }
    };
    unsubs.push(session.on!("session.idle", onDone));
    unsubs.push(session.on!("assistant.turn_end", onDone));

    try {
      await session.send!({ prompt });

      const textParts: string[] = [];
      const toolCalls: WikiToolCall[] = [];
      let contentIndex = 0;

      while (true) {
        while (queue.length > 0) {
          const item = queue.shift()!;
          if (item.kind === "text") {
            textParts.push(item.delta);
            yield {
              type: "text_delta",
              contentIndex,
              delta: item.delta,
              partial: { text: textParts.join(""), provider: this.name },
            };
          } else if (item.kind === "tool") {
            toolCalls.push(item.toolCall);
            const partial: PromptResult = {
              text: textParts.join(""),
              content: [...toolCalls],
              stopReason: "tool_use",
              provider: this.name,
              model: options.model,
              timestamp: Date.now(),
            };
            yield { type: "tool_call_done", contentIndex: ++contentIndex, toolCall: item.toolCall, partial };
          } else if (item.kind === "error") {
            const result: PromptResult = {
              text: "",
              content: [],
              stopReason: "error",
              provider: this.name,
              model: options.model,
              timestamp: Date.now(),
              errorMessage: item.message,
            };
            yield { type: "error", result };
            return result;
          } else {
            // done
            const text = textParts.join("");
            const content: PromptContentBlock[] = text ? [{ type: "text", text }] : [];
            for (const tc of toolCalls) content.push(tc);
            const result: PromptResult = {
              text,
              content,
              stopReason: toolCalls.length > 0 && !text ? "tool_use" : "stop",
              provider: this.name,
              model: options.model,
              timestamp: Date.now(),
            };
            yield { type: "done", result };
            return result;
          }
        }
        if (!done || queue.length > 0) await wait();
        if (done && queue.length === 0) break;
      }

      const text = textParts.join("");
      const content: PromptContentBlock[] = text ? [{ type: "text", text }] : [];
      for (const tc of toolCalls) content.push(tc);
      return {
        text,
        content,
        stopReason: toolCalls.length > 0 && !text ? "tool_use" : "stop",
        provider: this.name,
        model: options.model,
        timestamp: Date.now(),
      };
    } finally {
      for (const unsub of unsubs) unsub();
    }
  }

  /**
   * Build the session config from stored provider options + per-call options.
   */
  private buildSessionConfig(options: PromptCallOptions, streaming = false): CopilotSessionConfig {
    const hooks: CopilotSessionConfig["hooks"] = {};

    if (this.wikiRoot) {
      const wikiRoot = this.wikiRoot;
      hooks.onSessionStart = async () => {
        const indexPath = join(wikiRoot, "knowledge", "index.md");
        if (!existsSync(indexPath)) return null;
        const raw = readFileSync(indexPath, "utf8");
        // Cap injection to 32 KB so a large wiki doesn't exhaust context budget.
        const index = capBytes(raw, 32 * 1024);

        // Append auto-memory context (project-level instruction files).
        // Each coding agent stores project conventions in a different file;
        // include any that exist so the session is aware of project rules.
        const memoryResults = searchAutoMemory([""], { projectDir: wikiRoot, limit: 3 });
        const memorySection =
          memoryResults.length > 0
            ? "\n\n=== PROJECT MEMORY ===\n" +
              memoryResults.map((r) => `--- ${r.source} ---\n${r.content}`).join("\n\n") +
              "\n=== END PROJECT MEMORY ==="
            : "";

        // Append compile resume snapshot when a prior incomplete session exists.
        const resumeXml = await readResumeSnapshot(wikiRoot);
        const resumeSection = resumeXml
          ? `\n\n=== COMPILE RESUME ===\n${resumeXml}\n=== END COMPILE RESUME ===`
          : "";

        return {
          additionalContext:
            `=== WIKI INDEX (read-only context) ===\n${index}\n=== END WIKI INDEX ===${memorySection}${resumeSection}`,
        };
      };
    }

    const config: CopilotSessionConfig = {
      onPermissionRequest: approveAll,
    };

    if (options.model) config.model = options.model;
    if (Object.keys(hooks).length > 0) config.hooks = hooks;
    if (this.availableTools) config.availableTools = this.availableTools;
    if (this.excludedTools) config.excludedTools = this.excludedTools;
    if (this.mcpServers) config.mcpServers = this.mcpServers;
    if (this.workingDirectory) config.workingDirectory = this.workingDirectory;
    if (this.enableConfigDiscovery !== undefined) config.enableConfigDiscovery = this.enableConfigDiscovery;
    if (this.skillDirectories) config.skillDirectories = this.skillDirectories;
    if (streaming) config.streaming = true;

    return config;
  }

  /**
   * Extract the prompt text from a PromptContext. Prepends the system prompt
   * when present and uses the last message's content. Multi-turn history is
   * collapsed to the most recent user message — the Copilot SDK accepts a
   * single prompt string.
   */
  private extractPrompt(context: PromptContext): string {
    const lastMessage = context.messages.at(-1);
    const userText = typeof lastMessage?.content === "string"
      ? lastMessage.content
      : "";
    if (context.systemPrompt) {
      return `${context.systemPrompt}\n\n${userText}`;
    }
    return userText;
  }
}
