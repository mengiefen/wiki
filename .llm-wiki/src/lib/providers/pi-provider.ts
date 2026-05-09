/**
 * WikiLLMProvider backed by the Pi coding agent SDK
 * (@mariozechner/pi-coding-agent v0.72+).
 *
 * Pi is a minimal agentic coding harness by Mario Zechner (badlogic) that
 * supports multiple LLM providers (Anthropic, OpenAI, Google, etc.) via a
 * unified session-based API with a subscription event model.
 *
 * Capabilities:
 *   - streaming:    true  — yields text_delta events from message_update
 *   - tools:        false — Pi manages its own tool set (Read, Edit, Bash…)
 *   - thinking:     true  — mapped from our ThinkingLevel to Pi's levels
 *   - vision:       false — not wired in this implementation
 *   - modelListing: false — requires disk-based auth/model registry
 *   - caching:      false — managed internally by Pi
 *
 * Multi-turn context: the PromptContext message history is folded into a
 * single formatted prompt string per invocation (like ClaudeCodeProvider).
 *
 * Model resolution order:
 *   1. callOpts.model        (per-call override)
 *   2. PiProviderOptions.model  (from wiki.config.json llm.model)
 *   3. DEFAULT_MODEL ("claude-sonnet-4-5")
 *
 * Provider resolution order (the underlying LLM provider Pi talks to):
 *   1. PiProviderOptions.piProvider  (from wiki.config.json)
 *   2. DEFAULT_PI_PROVIDER ("anthropic")
 *
 * Requires @mariozechner/pi-coding-agent and @mariozechner/pi-ai to be installed.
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
} from "../llm-provider.js";
import { WikiProviderError } from "../llm-provider.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PROVIDER_NAME = "pi";
const DEFAULT_MODEL = "claude-sonnet-4-5";
const DEFAULT_PI_PROVIDER = "anthropic";

// ---------------------------------------------------------------------------
// Minimal injectable shapes (mirrors Pi SDK types at structural level)
// ---------------------------------------------------------------------------

/** Minimal shape of an assistant message returned from agent_end. */
export interface PiAssistantMessageLike {
  role: "assistant";
  content: Array<
    | { type: "text"; text: string }
    | { type: "thinking"; thinking: string }
    | { type: "toolCall"; id: string; name: string; arguments: unknown }
    | { type: string; [key: string]: unknown }
  >;
  model?: string;
  usage?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    totalTokens: number;
    cost?: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
  };
  /** "stop" | "length" | "toolUse" | "error" | "aborted" */
  stopReason?: string;
  errorMessage?: string;
}

export type PiAgentMessageLike =
  | PiAssistantMessageLike
  | { role: string; [key: string]: unknown };

/** Subset of Pi's AssistantMessageEvent union we care about. */
export type PiAssistantMessageEvent =
  | { type: "text_delta"; delta: string; contentIndex?: number }
  | { type: "thinking_delta"; delta: string; contentIndex?: number }
  | { type: string; [key: string]: unknown };

/** Subset of Pi's AgentSessionEvent union we care about. */
export type PiAgentSessionEvent =
  | {
      type: "message_update";
      assistantMessageEvent: PiAssistantMessageEvent;
    }
  | { type: "agent_end"; messages: PiAgentMessageLike[] }
  | { type: string; [key: string]: unknown };

/**
 * Minimal injectable interface around Pi's AgentSession.
 * The real AgentSession satisfies this structurally.
 */
export interface PiSessionLike {
  subscribe(listener: (event: PiAgentSessionEvent) => void): () => void;
  prompt(text: string): Promise<void>;
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Session factory
// ---------------------------------------------------------------------------

export interface PiSessionFactoryOptions {
  /** Underlying LLM provider, e.g. "anthropic", "openai". */
  piProvider: string;
  /** Model ID within that provider, e.g. "claude-sonnet-4-5". */
  model: string;
  /** Runtime API key override (not persisted to disk). */
  apiKey?: string;
  /** Pi thinking level: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" */
  thinkingLevel?: string;
  /** Disable Pi's built-in tools. "all" = all disabled, "builtin" = fs/shell disabled. */
  noTools?: "all" | "builtin";
  /**
   * Names of Pi built-in tools to enable. When provided alongside noTools, the
   * session starts with only the specified tools active.
   * Example: ["read", "bash"] enables only the read and bash tools.
   */
  tools?: string[];
  /** Working directory. */
  cwd?: string;
}

/**
 * Factory that creates a Pi session. Injectable for unit tests so that
 * tests never touch the real Pi SDK.
 */
export type PiSessionFactory = (opts: PiSessionFactoryOptions) => Promise<PiSessionLike>;

// ---------------------------------------------------------------------------
// Provider options
// ---------------------------------------------------------------------------

export interface PiProviderOptions {
  /** Underlying LLM provider Pi should use. Defaults to "anthropic". */
  piProvider?: string;
  /** Model ID within piProvider. Defaults to "claude-sonnet-4-5". */
  model?: string;
  /** Runtime API key forwarded to Pi's AuthStorage. */
  apiKey?: string;
  /** Default thinking level. Applied when callOpts.thinking is not set. */
  thinkingLevel?: string;
  /** Disable Pi's file-system and shell tools (default: "all"). */
  noTools?: "all" | "builtin";
  /**
   * Names of Pi built-in tools to enable.
   * When specified, the session activates only these tools by name.
   * Takes precedence over noTools when both are set.
   * Example: `["read", "bash"]`
   */
  tools?: string[];
  /** Working directory for the Pi session. Defaults to process.cwd(). */
  cwd?: string;
  /** Idle timeout in ms applied to session.prompt(). */
  timeoutMs?: number;
  /**
   * Injectable session factory.
   * When omitted, PiProvider creates real sessions via createAgentSession().
   * Provide a fake factory in unit tests.
   */
  sessionFactory?: PiSessionFactory;
}

// ---------------------------------------------------------------------------
// Provider implementation
// ---------------------------------------------------------------------------

export class PiProvider implements WikiLLMProvider {
  readonly name = PROVIDER_NAME;

  constructor(private readonly options: PiProviderOptions = {}) {}

  capabilities(): WikiProviderCapabilities {
    return {
      streaming: true,
      tools: true,         // Pi surfaces toolCall blocks in agent_end messages
      thinking: true,      // Pi's ThinkingLevel param is first-class
      vision: false,
      modelListing: false, // Requires disk-based model registry with API keys
      caching: false,      // Handled internally by Pi
    };
  }

  async complete(
    context: PromptContext,
    callOpts: PromptCallOptions = {},
  ): Promise<PromptResult> {
    const model = callOpts.model ?? this.options.model ?? DEFAULT_MODEL;

    try {
      const session = await this.openSession(model, callOpts);
      const prompt = this.buildPromptString(context);
      const textParts: string[] = [];
      let lastAssistantMsg: PiAssistantMessageLike | null = null;

      const unsubscribe = session.subscribe((event) => {
        if (event.type === "message_update") {
          const ae = (event as { type: "message_update"; assistantMessageEvent: PiAssistantMessageEvent })
            .assistantMessageEvent;
          if (ae.type === "text_delta" && typeof (ae as { delta?: string }).delta === "string") {
            textParts.push((ae as { delta: string }).delta);
          }
        } else if (event.type === "agent_end") {
          const { messages } = event as { type: "agent_end"; messages: PiAgentMessageLike[] };
          for (const m of messages) {
            if (m.role === "assistant") {
              lastAssistantMsg = m as PiAssistantMessageLike;
            }
          }
        }
      });

      try {
        await this.runPrompt(session, prompt, callOpts);
      } finally {
        unsubscribe();
        session.dispose();
      }

      return this.buildResult(model, textParts, lastAssistantMsg);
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
    const partial: Partial<PromptResult> = {
      provider: this.name,
      model,
      content: [],
      text: "",
    };

    yield { type: "start", partial };

    try {
      const session = await this.openSession(model, callOpts);
      const prompt = this.buildPromptString(context);

      // Queue for bridging the subscription callback → async generator.
      const deltaQueue: string[] = [];
      let wakeResolve: (() => void) | null = null;
      let lastAssistantMsg: PiAssistantMessageLike | null = null;

      const unsubscribe = session.subscribe((event) => {
        if (event.type === "message_update") {
          const ae = (event as { type: "message_update"; assistantMessageEvent: PiAssistantMessageEvent })
            .assistantMessageEvent;
          if (ae.type === "text_delta" && typeof (ae as { delta?: string }).delta === "string") {
            deltaQueue.push((ae as { delta: string }).delta);
            wakeResolve?.();
            wakeResolve = null;
          }
        } else if (event.type === "agent_end") {
          const { messages } = event as { type: "agent_end"; messages: PiAgentMessageLike[] };
          for (const m of messages) {
            if (m.role === "assistant") {
              lastAssistantMsg = m as PiAssistantMessageLike;
            }
          }
        }
      });

      // Run prompt concurrently; set settled flag + wake the generator loop when done.
      let promptError: unknown = null;
      let promptSettled = false;
      const promptDone = this.runPrompt(session, prompt, callOpts)
        .catch((e) => {
          promptError = e;
        })
        .finally(() => {
          promptSettled = true;
          wakeResolve?.();
          wakeResolve = null;
        });

      const textParts: string[] = [];
      let contentIndex = 0;

      try {
        while (true) {
          if (deltaQueue.length > 0) {
            // Drain all queued deltas
            while (deltaQueue.length > 0) {
              const delta = deltaQueue.shift()!;
              textParts.push(delta);
              partial.text = textParts.join("");
              yield {
                type: "text_delta",
                contentIndex,
                delta,
                partial: { ...partial } as PromptResult,
              };
              contentIndex++;
            }
          } else if (promptSettled) {
            // Prompt is done and the queue is empty — we're finished
            break;
          } else {
            // Wait until a delta arrives or the prompt settles
            await new Promise<void>((res) => {
              wakeResolve = res;
            });
          }
        }

        await promptDone;
      } finally {
        unsubscribe();
        session.dispose();
      }

      if (promptError) {
        throw promptError;
      }

      const result = this.buildResult(model, textParts, lastAssistantMsg);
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

  private async openSession(
    model: string,
    callOpts: PromptCallOptions,
  ): Promise<PiSessionLike> {
    const factory = this.options.sessionFactory ?? this.createRealSession.bind(this);
    return factory({
      piProvider: this.options.piProvider ?? DEFAULT_PI_PROVIDER,
      model,
      apiKey: this.options.apiKey,
      thinkingLevel: this.mapThinkingLevel(callOpts),
      noTools: this.options.noTools ?? "all",
      tools: this.options.tools,
      cwd: this.options.cwd,
    });
  }

  private async createRealSession(opts: PiSessionFactoryOptions): Promise<PiSessionLike> {
    let piCoding: {
      createAgentSession: (o: Record<string, unknown>) => Promise<{ session: PiSessionLike }>;
      AuthStorage: {
        create: (path?: string) => { setRuntimeApiKey: (p: string, k: string) => void };
      };
      ModelRegistry: { create: (a: unknown) => unknown };
      SessionManager: { inMemory: () => unknown };
    };
    let piAi: { getModel: (provider: string, modelId: string) => unknown };

    try {
      piCoding = (await import("@mariozechner/pi-coding-agent")) as typeof piCoding;
      piAi = (await import("@mariozechner/pi-ai")) as typeof piAi;
    } catch (err) {
      throw new WikiProviderError(
        this.name,
        "Failed to load Pi SDK packages (@mariozechner/pi-coding-agent, @mariozechner/pi-ai). " +
          "Install them with: npm install @mariozechner/pi-coding-agent @mariozechner/pi-ai",
        err,
      );
    }

    const authStorage = piCoding.AuthStorage.create();
    if (opts.apiKey) {
      authStorage.setRuntimeApiKey(opts.piProvider, opts.apiKey);
    }

    const modelRegistry = piCoding.ModelRegistry.create(authStorage);
    const model = piAi.getModel(opts.piProvider, opts.model);
    if (!model) {
      throw new WikiProviderError(
        this.name,
        `Model "${opts.piProvider}/${opts.model}" not found in the Pi model registry. ` +
          "Check available models at https://pi.dev/docs/latest/models",
      );
    }

    const { session } = await piCoding.createAgentSession({
      model,
      thinkingLevel: opts.thinkingLevel,
      authStorage,
      modelRegistry,
      noTools: opts.noTools,
      tools: opts.tools,
      cwd: opts.cwd,
      sessionManager: piCoding.SessionManager.inMemory(),
    });

    return session;
  }

  /**
   * Run session.prompt() with an optional timeout / abort signal.
   */
  private async runPrompt(
    session: PiSessionLike,
    text: string,
    callOpts: PromptCallOptions,
  ): Promise<void> {
    const timeoutMs = callOpts.timeoutMs ?? this.options.timeoutMs;

    if (!timeoutMs && !callOpts.signal) {
      return session.prompt(text);
    }

    const races: Promise<void>[] = [session.prompt(text)];
    const cleanups: Array<() => void> = [];

    if (timeoutMs) {
      races.push(
        new Promise<never>((_, reject) => {
          const id = setTimeout(
            () => reject(new Error(`Pi session timed out after ${timeoutMs}ms`)),
            timeoutMs,
          );
          cleanups.push(() => clearTimeout(id));
        }),
      );
    }

    if (callOpts.signal) {
      const sig = callOpts.signal;
      races.push(
        new Promise<never>((_, reject) => {
          if (sig.aborted) {
            reject(new Error("Request aborted"));
            return;
          }
          const handler = () => reject(new Error("Request aborted"));
          sig.addEventListener("abort", handler, { once: true });
          cleanups.push(() => sig.removeEventListener("abort", handler));
        }),
      );
    }

    try {
      await Promise.race(races);
    } finally {
      cleanups.forEach((c) => c());
    }
  }

  /**
   * Map our ThinkingLevel to Pi's thinking level string.
   * Pi uses "off" | "minimal" | "low" | "medium" | "high" | "xhigh".
   */
  private mapThinkingLevel(callOpts: PromptCallOptions): string | undefined {
    const { thinking } = callOpts;
    if (thinking === false) return "off";
    if (thinking === true) return "medium";
    if (thinking === "low") return "low";
    if (thinking === "medium") return "medium";
    if (thinking === "high") return "high";
    return this.options.thinkingLevel; // undefined is fine — Pi uses its default
  }

  /**
   * Map Pi's stopReason to our PromptStopReason.
   * Pi: "stop" | "length" | "toolUse" | "error" | "aborted"
   * Us: "stop" | "length" | "tool_use" | "error" | "aborted"
   */
  private mapStopReason(
    piStopReason?: string,
  ): "stop" | "length" | "tool_use" | "error" | "aborted" {
    switch (piStopReason) {
      case "length":
        return "length";
      case "toolUse":
        return "tool_use";
      case "error":
        return "error";
      case "aborted":
        return "aborted";
      default:
        return "stop";
    }
  }

  /**
   * Build a PromptResult from collected text deltas and the last AssistantMessage.
   */
  private buildResult(
    model: string,
    textParts: string[],
    lastMsg: PiAssistantMessageLike | null,
  ): PromptResult {
    const stopReason = this.mapStopReason(lastMsg?.stopReason);

    if (stopReason === "error") {
      return this.errorResult(model, lastMsg?.errorMessage ?? "Pi agent returned error");
    }

    const textStr = textParts.join("");
    const content: PromptContentBlock[] = [];

    // Emit structured content blocks from the last assistant message
    if (lastMsg) {
      for (const block of lastMsg.content) {
        if (block.type === "text" && "text" in block) {
          content.push({ type: "text", text: String(block.text) });
        } else if (block.type === "thinking" && "thinking" in block) {
          content.push({ type: "thinking", thinking: (block as { type: "thinking"; thinking: string }).thinking });
        } else if (block.type === "toolCall" && "id" in block) {
          const tc = block as { type: "toolCall"; id: string; name: string; arguments: unknown };
          content.push({
            type: "tool_call",
            id: tc.id,
            name: tc.name,
            arguments: (tc.arguments as Record<string, unknown>) ?? {},
          });
        }
      }
    }

    // Fall back to a single text block when no structured content
    if (content.length === 0 && textStr) {
      content.push({ type: "text", text: textStr });
    }

    return {
      text: textStr,
      content,
      stopReason,
      provider: this.name,
      model: lastMsg?.model ?? model,
      usage: lastMsg?.usage
        ? {
            input: lastMsg.usage.input,
            output: lastMsg.usage.output,
            cacheRead: lastMsg.usage.cacheRead,
            cacheWrite: lastMsg.usage.cacheWrite,
            totalTokens: lastMsg.usage.totalTokens,
            cost: lastMsg.usage.cost,
          }
        : undefined,
      timestamp: Date.now(),
    };
  }

  private errorResult(model: string, message: string): PromptResult {
    return {
      text: "",
      content: [],
      stopReason: "error",
      provider: this.name,
      model,
      errorMessage: message,
      timestamp: Date.now(),
    };
  }

  /**
   * Collapse PromptMessage[] (+ optional systemPrompt) into a single prompt string.
   * Single-message contexts: raw content. Multi-turn: Human/Assistant prefixes.
   */
  private buildPromptString(context: PromptContext): string {
    const { messages, systemPrompt } = context;

    const msgParts = this.messagesToParts(messages);
    const allParts = systemPrompt
      ? [`[System]\n${systemPrompt}`, ...msgParts]
      : msgParts;

    if (allParts.length === 1 && !systemPrompt) {
      return allParts[0];
    }

    return allParts.join("\n\n");
  }

  private messagesToParts(messages: PromptMessage[]): string[] {
    if (messages.length === 0) return [];

    if (messages.length === 1) {
      const msg = messages[0];
      return [
        typeof msg.content === "string"
          ? msg.content
          : this.extractText(msg.content as Array<{ type: string; text?: string }>),
      ];
    }

    return messages.map((msg) => {
      const label = msg.role === "user" ? "Human" : "Assistant";
      const text =
        typeof msg.content === "string"
          ? msg.content
          : this.extractText(msg.content as Array<{ type: string; text?: string }>);
      return `${label}: ${text}`;
    });
  }

  private extractText(blocks: Array<{ type: string; text?: string }>): string {
    return blocks
      .filter((b) => b.type === "text" && b.text)
      .map((b) => b.text!)
      .join("");
  }
}
