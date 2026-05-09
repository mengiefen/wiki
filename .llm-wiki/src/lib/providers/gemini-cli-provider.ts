/**
 * WikiLLMProvider backed by the Gemini CLI binary (@google/gemini-cli).
 *
 * Unlike the direct `gemini` provider (which uses @google/genai SDK), this
 * provider spawns the `gemini` binary as a subprocess in headless mode and
 * parses its NDJSON stream-json output. This means it uses whatever auth the
 * user has already configured with the Gemini CLI (API key or OAuth), and it
 * can leverage the CLI's built-in agentic loop when needed.
 *
 * Capabilities:
 *   - streaming:    true  — yields text_delta events from assistant delta lines
 *   - tools:        false — Gemini CLI manages its own tool set
 *   - thinking:     false — not surfaced in stream-json output
 *   - vision:       false — not wired in this implementation
 *   - modelListing: false — CLI does not expose model listing via subprocess
 *   - caching:      false — managed internally by the CLI
 *
 * CLI invocation:
 *   gemini -p <prompt> -m <model> --output-format stream-json -y --skip-trust
 *
 * stream-json NDJSON events (from official Gemini CLI headless docs):
 *   {"type":"init",        "session_id":"...", "model":"gemini-2.5-flash"}
 *   {"type":"message",     "role":"assistant", "content":"...", "delta":true}
 *   {"type":"tool_use",    "id":"...", "name":"read_file", "input":{...}}
 *   {"type":"tool_result", "tool_use_id":"...", "content":"..."}
 *   {"type":"error",       "message":"..."}
 *   {"type":"result",      "status":"success", "stats":{input_tokens, output_tokens, ...}}
 *
 * Multi-turn context: message history is folded into a single formatted
 * prompt string per invocation (same approach as ClaudeCodeProvider).
 *
 * Model resolution order:
 *   1. callOpts.model        (per-call override)
 *   2. GeminiCliProviderOptions.model  (from wiki.config.json llm.model)
 *   3. DEFAULT_MODEL ("gemini-2.5-flash")
 *
 * Requires the Gemini CLI to be installed and authenticated:
 *   npm install -g @google/gemini-cli  (or brew install gemini-cli)
 *   gemini  (interactive login once)
 */

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, readFileSync } from "node:fs";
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
import { capBytes } from "../utils/truncate.js";
import { searchAutoMemory } from "../utils/auto-memory.js";
import { readResumeSnapshot } from "../compile-session.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PROVIDER_NAME = "gemini_cli";
const DEFAULT_MODEL = "gemini-2.5-flash";

// ---------------------------------------------------------------------------
// NDJSON line types
// ---------------------------------------------------------------------------

export interface GeminiCliInitLine {
  type: "init";
  session_id?: string;
  model?: string;
  timestamp?: string;
}

export interface GeminiCliMessageLine {
  type: "message";
  role: "user" | "assistant" | string;
  content: string;
  delta?: boolean;
  timestamp?: string;
}

export interface GeminiCliResultStats {
  total_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
  cached?: number;
  duration_ms?: number;
  tool_calls?: number;
}

export interface GeminiCliResultLine {
  type: "result";
  status: "success" | "error" | string;
  stats?: GeminiCliResultStats;
  error?: string;
  timestamp?: string;
}

/** Tool call request from the Gemini agent (agent executes internally). */
export interface GeminiCliToolUseLine {
  type: "tool_use";
  id: string;
  name: string;
  input?: Record<string, unknown>;
}

/** Result of a tool call executed by the Gemini agent. */
export interface GeminiCliToolResultLine {
  type: "tool_result";
  tool_use_id: string;
  content?: string;
}

/** Non-fatal error emitted during the agent session. */
export interface GeminiCliErrorLine {
  type: "error";
  message: string;
}

export type GeminiCliLine =
  | GeminiCliInitLine
  | GeminiCliMessageLine
  | GeminiCliResultLine
  | GeminiCliToolUseLine
  | GeminiCliToolResultLine
  | GeminiCliErrorLine
  | { type: string; [key: string]: unknown };

// ---------------------------------------------------------------------------
// Injectable subprocess interface
// ---------------------------------------------------------------------------

/**
 * Minimal interface for a running Gemini CLI subprocess.
 * Async-iterable over stdout lines; provides exit code promise.
 * The real implementation wraps node:child_process; tests inject a fake.
 */
export interface GeminiCliLineStream extends AsyncIterable<string> {
  /** Resolves to the process exit code when the subprocess terminates. */
  readonly exitCodePromise: Promise<number>;
}

/**
 * Factory that spawns a Gemini CLI subprocess.
 * Injectable in unit tests to avoid any real process execution.
 */
export type GeminiCliProcessFactory = (opts: {
  args: string[];
  cwd?: string;
  env?: Record<string, string | undefined>;
}) => GeminiCliLineStream;

// ---------------------------------------------------------------------------
// Provider options
// ---------------------------------------------------------------------------

export interface GeminiCliProviderOptions {
  /** Model to request via `-m` flag. Defaults to DEFAULT_MODEL. */
  model?: string;
  /** Path to the `gemini` binary. Defaults to "gemini" (uses PATH). */
  geminiPath?: string;
  /** Working directory for the subprocess. Defaults to process.cwd(). */
  cwd?: string;
  /** Idle timeout in ms. Rejects if the subprocess takes too long. */
  timeoutMs?: number;
  /**
   * Extra env vars merged into the subprocess environment.
   * Use { GEMINI_API_KEY: "..." } to pass an API key without modifying
   * process.env.
   */
  env?: Record<string, string | undefined>;
  /**
   * Injectable process factory — provide in unit tests to avoid spawning
   * a real subprocess.
   */
  processFactory?: GeminiCliProcessFactory;

  // ---------------------------------------------------------------------------
  // Agent / agentic-loop flags (D1)
  // ---------------------------------------------------------------------------

  /**
   * Approval mode for agent tool use.
   * When set, passes `--approval-mode <mode>` and suppresses the legacy `-y` flag.
   * - `"default"` — interactive approval for each tool use
   * - `"auto_edit"` — auto-approve edits but confirm destructive actions
   * - `"yolo"` — approve everything automatically (equivalent to the old `-y`)
   * - `"plan"` — show planned actions, require manual approval before executing
   */
  approvalMode?: "default" | "auto_edit" | "yolo" | "plan";

  /** Enable sandboxed execution via `--sandbox`. */
  sandbox?: boolean;

  /**
   * Path to a policy file that restricts what the agent may do.
   * Passed as `--policy <path>`.
   */
  policy?: string;

  /**
   * Path to an admin-level policy file.
   * Passed as `--admin-policy <path>`.
   */
  adminPolicy?: string;

  /**
   * Names of MCP servers the agent is allowed to use.
   * Passed as `--allowed-mcp-server-names name1,name2,...`
   * MCP server definitions must be configured in the user's Gemini settings.json.
   */
  allowedMcpServerNames?: string[];

  /**
   * Names of CLI extensions to enable.
   * Passed as `--extensions ext1,ext2,...`
   */
  extensions?: string[];

  /**
   * Resume a previous Gemini session.
   * - `"latest"` — resume the most recent session
   * - A numeric index (e.g. `3`) — resume by session number
   * - A UUID string — resume by session ID
   * Passed as `--resume <value>`.
   */
  resume?: "latest" | string | number;

  /**
   * Explicit session ID for the new session.
   * Passed as `--session-id <id>`.
   */
  sessionId?: string;

  /**
   * Additional directories to include in the agent's context.
   * Each entry produces a separate `--include-directories <dir>` flag.
   */
  includeDirectories?: string[];

  /**
   * Path to the wiki root directory.
   * When provided, the wiki index, project memory files, and any active compile
   * resume snapshot are injected into the system prompt on every call.
   */
  wikiRoot?: string;
}

// ---------------------------------------------------------------------------
// Provider implementation
// ---------------------------------------------------------------------------

export class GeminiCliProvider implements WikiLLMProvider {
  readonly name = PROVIDER_NAME;

  /**
   * Build an optional wiki context block to prepend to every prompt.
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

  constructor(private readonly options: GeminiCliProviderOptions = {}) {}

  capabilities(): WikiProviderCapabilities {
    return {
      streaming: true,
      tools: false,        // Gemini CLI manages its own tool set
      thinking: false,     // Not surfaced in stream-json output
      vision: false,
      modelListing: false,
      caching: false,
    };
  }

  async complete(
    context: PromptContext,
    callOpts: PromptCallOptions = {},
  ): Promise<PromptResult> {
    const model = callOpts.model ?? this.options.model ?? DEFAULT_MODEL;
    const wikiContext = await this.buildWikiContext();
    const enrichedContext = wikiContext
      ? { ...context, systemPrompt: wikiContext + (context.systemPrompt ? `\n\n${context.systemPrompt}` : "") }
      : context;

    try {
      const prompt = this.buildPromptString(enrichedContext);
      const lineStream = this.openProcess(model, prompt, callOpts);
      const textParts: string[] = [];
      let initLine: GeminiCliInitLine | null = null;
      let resultLine: GeminiCliResultLine | null = null;
      const toolCalls: WikiToolCall[] = [];

      for await (const raw of lineStream) {
        const line = this.parseLine(raw);
        if (!line) continue;
        if (line.type === "init") {
          initLine = line as GeminiCliInitLine;
        } else if (line.type === "message") {
          const msg = line as GeminiCliMessageLine;
          if (msg.role === "assistant" && msg.delta && msg.content) {
            textParts.push(msg.content);
          }
        } else if (line.type === "tool_use") {
          const tu = line as GeminiCliToolUseLine;
          toolCalls.push({ type: "tool_call", id: tu.id, name: tu.name, arguments: tu.input ?? {} });
        } else if (line.type === "result") {
          resultLine = line as GeminiCliResultLine;
        }
      }

      const exitCode = await lineStream.exitCodePromise;
      if (exitCode !== 0 && !resultLine) {
        return this.errorResult(model, `gemini CLI exited with code ${exitCode}`);
      }

      return this.buildResult(model, textParts, toolCalls, initLine, resultLine);
    } catch (err) {
      return this.errorResult(
        model,
        err instanceof WikiProviderError
          ? err.message
          : err instanceof Error
            ? err.message
            : String(err),
      );
    }
  }

  async *stream(
    context: PromptContext,
    callOpts: PromptCallOptions = {},
  ): AsyncGenerator<PromptStreamEvent, PromptResult> {
    const model = callOpts.model ?? this.options.model ?? DEFAULT_MODEL;
    const wikiContext = await this.buildWikiContext();
    const enrichedContext = wikiContext
      ? { ...context, systemPrompt: wikiContext + (context.systemPrompt ? `\n\n${context.systemPrompt}` : "") }
      : context;
    const partial: Partial<PromptResult> = {
      provider: this.name,
      model,
      content: [],
      text: "",
    };

    yield { type: "start", partial };

    try {
      const prompt = this.buildPromptString(enrichedContext);
      const lineStream = this.openProcess(model, prompt, callOpts);
      const textParts: string[] = [];
      let contentIndex = 0;
      let initLine: GeminiCliInitLine | null = null;
      let resultLine: GeminiCliResultLine | null = null;
      const toolCalls: WikiToolCall[] = [];

      for await (const raw of lineStream) {
        const line = this.parseLine(raw);
        if (!line) continue;
        if (line.type === "init") {
          initLine = line as GeminiCliInitLine;
        } else if (line.type === "message") {
          const msg = line as GeminiCliMessageLine;
          if (msg.role === "assistant" && msg.delta && msg.content) {
            textParts.push(msg.content);
            partial.text = textParts.join("");
            yield {
              type: "text_delta",
              contentIndex,
              delta: msg.content,
              partial: { ...partial } as PromptResult,
            };
            contentIndex++;
          }
        } else if (line.type === "tool_use") {
          const tu = line as GeminiCliToolUseLine;
          const toolCall: WikiToolCall = {
            type: "tool_call",
            id: tu.id,
            name: tu.name,
            arguments: tu.input ?? {},
          };
          toolCalls.push(toolCall);
          yield {
            type: "tool_call_done",
            contentIndex: contentIndex++,
            toolCall,
            partial: { ...partial } as PromptResult,
          };
        } else if (line.type === "result") {
          resultLine = line as GeminiCliResultLine;
        }
      }

      const exitCode = await lineStream.exitCodePromise;
      if (exitCode !== 0 && !resultLine) {
        const result = this.errorResult(model, `gemini CLI exited with code ${exitCode}`);
        yield { type: "error", result };
        return result;
      }

      const result = this.buildResult(model, textParts, toolCalls, initLine, resultLine);
      if (result.stopReason === "error") {
        yield { type: "error", result };
      } else {
        yield { type: "done", result };
      }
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

  private openProcess(
    model: string,
    prompt: string,
    callOpts: PromptCallOptions,
  ): GeminiCliLineStream {
    const args = this.buildArgs(model, prompt);
    const factory = this.options.processFactory ?? this.createRealProcess.bind(this);
    const stream = factory({
      args,
      cwd: this.options.cwd,
      env: this.options.env,
    });

    if (!callOpts.timeoutMs && !this.options.timeoutMs && !callOpts.signal) {
      return stream;
    }

    return this.wrapWithTimeout(stream, callOpts);
  }

  private buildArgs(model: string, prompt: string): string[] {
    const args: string[] = [
      "-p", prompt,
      "-m", model,
      "--output-format", "stream-json",
      "--skip-trust",
    ];

    // Use --approval-mode when specified; fall back to legacy -y for backward compat.
    if (this.options.approvalMode) {
      args.push("--approval-mode", this.options.approvalMode);
    } else {
      args.push("-y");
    }

    if (this.options.sandbox) {
      args.push("--sandbox");
    }
    if (this.options.policy) {
      args.push("--policy", this.options.policy);
    }
    if (this.options.adminPolicy) {
      args.push("--admin-policy", this.options.adminPolicy);
    }
    if (this.options.allowedMcpServerNames?.length) {
      args.push("--allowed-mcp-server-names", this.options.allowedMcpServerNames.join(","));
    }
    if (this.options.extensions?.length) {
      args.push("--extensions", this.options.extensions.join(","));
    }
    if (this.options.resume !== undefined) {
      args.push("--resume", String(this.options.resume));
    }
    if (this.options.sessionId) {
      args.push("--session-id", this.options.sessionId);
    }
    if (this.options.includeDirectories?.length) {
      for (const dir of this.options.includeDirectories) {
        args.push("--include-directories", dir);
      }
    }

    return args;
  }

  /** Parse a raw line to a typed GeminiCliLine; returns null for non-JSON lines. */
  private parseLine(raw: string): GeminiCliLine | null {
    const trimmed = raw.trim();
    if (!trimmed || !trimmed.startsWith("{")) return null;
    try {
      return JSON.parse(trimmed) as GeminiCliLine;
    } catch {
      return null;
    }
  }

  private buildResult(
    model: string,
    textParts: string[],
    toolCalls: WikiToolCall[],
    initLine: GeminiCliInitLine | null,
    resultLine: GeminiCliResultLine | null,
  ): PromptResult {
    if (resultLine?.status === "error") {
      return this.errorResult(
        model,
        resultLine.error ?? "Gemini CLI returned error status",
      );
    }

    const textStr = textParts.join("");
    const content: PromptContentBlock[] = [];
    if (textStr) content.push({ type: "text", text: textStr });
    for (const tc of toolCalls) content.push(tc);

    const stats = resultLine?.stats;
    const usage = stats
      ? {
          input: stats.input_tokens ?? 0,
          output: stats.output_tokens ?? 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: stats.total_tokens ?? (stats.input_tokens ?? 0) + (stats.output_tokens ?? 0),
        }
      : undefined;

    return {
      text: textStr,
      content,
      stopReason: "stop",
      provider: this.name,
      model: initLine?.model ?? model,
      usage,
      timestamp: Date.now(),
    };
  }

  private errorResult(model: string, message: string): PromptResult {
    return {
      text: "",
      content: [],
      stopReason: "error",
      errorMessage: message,
      provider: this.name,
      model,
      timestamp: Date.now(),
    };
  }

  /**
   * Fold PromptContext messages into a single formatted prompt string.
   * System prompts are prepended; turns are labelled Human/Assistant.
   */
  private buildPromptString(context: PromptContext): string {
    const parts: string[] = [];

    if (context.systemPrompt) {
      parts.push(`[System]\n${context.systemPrompt}`);
    }

    for (const msg of context.messages) {
      const label = msg.role === "assistant" ? "Assistant" : "Human";
      parts.push(`${label}: ${this.extractText(msg)}`);
    }

    return parts.join("\n\n");
  }

  private extractText(msg: PromptMessage): string {
    if (typeof msg.content === "string") return msg.content;
    if (Array.isArray(msg.content)) {
      return msg.content
        .filter((b) => b.type === "text" && "text" in b)
        .map((b) => (b as { text: string }).text)
        .join("");
    }
    return "";
  }

  /**
   * Creates a real subprocess-backed GeminiCliLineStream.
   * Lazily imported so unit tests never touch child_process.
   */
  private createRealProcess(opts: {
    args: string[];
    cwd?: string;
    env?: Record<string, string | undefined>;
  }): GeminiCliLineStream {
    const geminiPath = this.options.geminiPath ?? "gemini";
    const mergedEnv = { ...process.env, ...opts.env };

    const child = spawn(geminiPath, opts.args, {
      cwd: opts.cwd ?? process.cwd(),
      env: mergedEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let exitResolve!: (code: number) => void;
    const exitCodePromise = new Promise<number>((res) => {
      exitResolve = res;
    });

    child.on("close", (code) => exitResolve(code ?? 0));
    child.on("error", () => exitResolve(1));

    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const lineQueue: string[] = [];
    let wakeResolve: (() => void) | null = null;
    let done = false;

    rl.on("line", (line) => {
      lineQueue.push(line);
      wakeResolve?.();
      wakeResolve = null;
    });

    rl.on("close", () => {
      done = true;
      wakeResolve?.();
      wakeResolve = null;
    });

    const stream: GeminiCliLineStream = {
      exitCodePromise,
      async *[Symbol.asyncIterator]() {
        while (true) {
          while (lineQueue.length > 0) {
            yield lineQueue.shift()!;
          }
          if (done) break;
          await new Promise<void>((res) => {
            wakeResolve = res;
          });
        }
        // Drain any lines that arrived after done flag was set
        while (lineQueue.length > 0) {
          yield lineQueue.shift()!;
        }
      },
    };

    return stream;
  }

  /**
   * Wrap a GeminiCliLineStream with a timeout and/or abort signal.
   * When triggered, throws an error which the caller catches.
   */
  private wrapWithTimeout(
    stream: GeminiCliLineStream,
    callOpts: PromptCallOptions,
  ): GeminiCliLineStream {
    const timeoutMs = callOpts.timeoutMs ?? this.options.timeoutMs;
    const signal = callOpts.signal;

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let abortHandler: (() => void) | undefined;
    let reject!: (err: Error) => void;

    const cancelPromise = new Promise<never>((_, rej) => {
      reject = rej;
    });

    if (timeoutMs) {
      timeoutId = setTimeout(
        () => reject(new Error(`gemini CLI timed out after ${timeoutMs}ms`)),
        timeoutMs,
      );
    }

    if (signal) {
      if (signal.aborted) {
        reject(new Error("Request aborted"));
      } else {
        abortHandler = () => reject(new Error("Request aborted"));
        signal.addEventListener("abort", abortHandler, { once: true });
      }
    }

    const cleanup = () => {
      if (timeoutId) clearTimeout(timeoutId);
      if (signal && abortHandler) signal.removeEventListener("abort", abortHandler);
    };

    const wrappedStream: GeminiCliLineStream = {
      exitCodePromise: stream.exitCodePromise,
      async *[Symbol.asyncIterator]() {
        try {
          let cancelled = false;
          cancelPromise.then(() => { cancelled = true; });
          for await (const line of stream) {
            if (cancelled) break;
            yield line;
          }
        } finally {
          cleanup();
        }
      },
    };

    return wrappedStream;
  }
}
