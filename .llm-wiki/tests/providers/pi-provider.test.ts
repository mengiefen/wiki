/**
 * Unit tests for PiProvider.
 *
 * All tests use the injectable sessionFactory to avoid any real Pi SDK calls.
 * The fake session fires subscription events synchronously from within prompt().
 */

import { describe, expect, it, vi } from "vitest";
import {
  PiProvider,
  type PiAgentSessionEvent,
  type PiAssistantMessageLike,
  type PiSessionFactory,
  type PiSessionFactoryOptions,
  type PiSessionLike,
} from "../../src/lib/providers/pi-provider.js";
import { WikiProviderError } from "../../src/lib/llm-provider.js";

// ---------------------------------------------------------------------------
// Fake session builder
// ---------------------------------------------------------------------------

interface FakeSessionOptions {
  textDeltas?: string[];
  thinkingDeltas?: string[];
  toolCalls?: { id: string; name: string; arguments: unknown }[];
  stopReason?: string;
  errorMessage?: string;
  model?: string;
  usage?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    totalTokens: number;
    cost?: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
  };
  throwOnPrompt?: Error;
}

function makeFakeSession(opts: FakeSessionOptions = {}): PiSessionLike & { disposeMock: ReturnType<typeof vi.fn> } {
  let listener: ((event: PiAgentSessionEvent) => void) | null = null;
  const disposeMock = vi.fn();

  const session: PiSessionLike & { disposeMock: ReturnType<typeof vi.fn> } = {
    disposeMock,
    subscribe(cb) {
      listener = cb;
      return () => {
        listener = null;
      };
    },
    async prompt(_text: string): Promise<void> {
      if (opts.throwOnPrompt) {
        throw opts.throwOnPrompt;
      }

      // Emit text_delta events
      for (const delta of opts.textDeltas ?? []) {
        listener?.({
          type: "message_update",
          assistantMessageEvent: { type: "text_delta", delta, contentIndex: 0 },
        });
      }

      // Emit thinking_delta events
      for (const delta of opts.thinkingDeltas ?? []) {
        listener?.({
          type: "message_update",
          assistantMessageEvent: { type: "thinking_delta", delta, contentIndex: 0 },
        });
      }

      // Build final assistant message
      const textContent =
        opts.textDeltas && opts.textDeltas.length > 0
          ? opts.textDeltas.join("")
          : "";
      const content: PiAssistantMessageLike["content"] = [];
      if (textContent) {
        content.push({ type: "text", text: textContent });
      }
      for (const tc of opts.toolCalls ?? []) {
        content.push({ type: "toolCall", id: tc.id, name: tc.name, arguments: tc.arguments });
      }

      const assistantMsg: PiAssistantMessageLike = {
        role: "assistant",
        content,
        model: opts.model ?? "claude-sonnet-4-5",
        usage: opts.usage ?? {
          input: 10,
          output: 20,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 30,
        },
        stopReason: opts.stopReason ?? "stop",
        errorMessage: opts.errorMessage,
      };

      // Emit agent_end
      listener?.({
        type: "agent_end",
        messages: [assistantMsg],
      });
    },
    dispose: disposeMock,
  };

  return session;
}

function makeFactory(
  session: PiSessionLike,
  captureOpts?: { value?: PiSessionFactoryOptions },
): PiSessionFactory {
  return async (opts) => {
    if (captureOpts) captureOpts.value = opts;
    return session;
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("PiProvider", () => {
  // 1. Identity
  it("has name 'pi'", () => {
    const provider = new PiProvider();
    expect(provider.name).toBe("pi");
  });

  // 2. Capabilities
  it("reports correct capabilities", () => {
    const caps = new PiProvider().capabilities();
    expect(caps.streaming).toBe(true);
    expect(caps.thinking).toBe(true);
    expect(caps.tools).toBe(true);
    expect(caps.vision).toBe(false);
    expect(caps.modelListing).toBe(false);
    expect(caps.caching).toBe(false);
  });

  // 3. complete() happy path
  it("complete() returns concatenated text from text_delta events", async () => {
    const session = makeFakeSession({ textDeltas: ["Hello, ", "world!"] });
    const provider = new PiProvider({ sessionFactory: makeFactory(session) });

    const result = await provider.complete({
      messages: [{ role: "user", content: "Hi" }],
    });

    expect(result.text).toBe("Hello, world!");
    expect(result.stopReason).toBe("stop");
    expect(result.provider).toBe("pi");
  });

  // 4. complete() empty response
  it("complete() returns empty text and stopReason 'stop' when no text deltas", async () => {
    const session = makeFakeSession({ textDeltas: [] });
    const provider = new PiProvider({ sessionFactory: makeFactory(session) });

    const result = await provider.complete({
      messages: [{ role: "user", content: "Hi" }],
    });

    expect(result.text).toBe("");
    expect(result.stopReason).toBe("stop");
  });

  // 5. complete() session.prompt throws
  it("complete() returns error result when session.prompt() throws", async () => {
    const session = makeFakeSession({ throwOnPrompt: new Error("API key expired") });
    const provider = new PiProvider({ sessionFactory: makeFactory(session) });

    const result = await provider.complete({
      messages: [{ role: "user", content: "Hi" }],
    });

    expect(result.stopReason).toBe("error");
    expect(result.errorMessage).toContain("API key expired");
    expect(result.text).toBe("");
  });

  // 6. complete() usage populated
  it("complete() populates usage from the assistant message", async () => {
    const usage = { input: 100, output: 50, cacheRead: 10, cacheWrite: 5, totalTokens: 165 };
    const session = makeFakeSession({ textDeltas: ["ok"], usage });
    const provider = new PiProvider({ sessionFactory: makeFactory(session) });

    const result = await provider.complete({
      messages: [{ role: "user", content: "test" }],
    });

    expect(result.usage).toEqual(usage);
  });

  // 7. stopReason "toolUse" → "tool_use"
  it("complete() maps Pi stopReason 'toolUse' to 'tool_use'", async () => {
    const session = makeFakeSession({
      textDeltas: ["thinking..."],
      stopReason: "toolUse",
    });
    const provider = new PiProvider({ sessionFactory: makeFactory(session) });

    const result = await provider.complete({
      messages: [{ role: "user", content: "test" }],
    });

    expect(result.stopReason).toBe("tool_use");
  });

  // 8. stopReason "aborted" → "aborted"
  it("complete() maps Pi stopReason 'aborted' to 'aborted'", async () => {
    const session = makeFakeSession({ textDeltas: [], stopReason: "aborted" });
    const provider = new PiProvider({ sessionFactory: makeFactory(session) });

    const result = await provider.complete({
      messages: [{ role: "user", content: "test" }],
    });

    expect(result.stopReason).toBe("aborted");
  });

  // 9. stopReason "error" with errorMessage
  it("complete() returns error result when assistant stopReason is 'error'", async () => {
    const session = makeFakeSession({
      stopReason: "error",
      errorMessage: "Context window exceeded",
    });
    const provider = new PiProvider({ sessionFactory: makeFactory(session) });

    const result = await provider.complete({
      messages: [{ role: "user", content: "test" }],
    });

    expect(result.stopReason).toBe("error");
    expect(result.errorMessage).toContain("Context window exceeded");
  });

  // 10. complete() model in result
  it("complete() reflects model name from assistant message in result", async () => {
    const session = makeFakeSession({ textDeltas: ["Hi"], model: "claude-opus-4-7" });
    const provider = new PiProvider({ sessionFactory: makeFactory(session) });

    const result = await provider.complete({
      messages: [{ role: "user", content: "test" }],
    });

    expect(result.model).toBe("claude-opus-4-7");
  });

  // 11. complete() provider name in result
  it("complete() always sets provider to 'pi'", async () => {
    const session = makeFakeSession({ textDeltas: [] });
    const provider = new PiProvider({ sessionFactory: makeFactory(session) });

    const result = await provider.complete({
      messages: [{ role: "user", content: "test" }],
    });

    expect(result.provider).toBe("pi");
  });

  // 12. complete() disposes session on success
  it("complete() disposes the session after success", async () => {
    const session = makeFakeSession({ textDeltas: ["ok"] });
    const provider = new PiProvider({ sessionFactory: makeFactory(session) });

    await provider.complete({ messages: [{ role: "user", content: "test" }] });

    expect(session.disposeMock).toHaveBeenCalledOnce();
  });

  // 13. complete() disposes session on error
  it("complete() disposes the session even when prompt() throws", async () => {
    const session = makeFakeSession({ throwOnPrompt: new Error("fail") });
    const provider = new PiProvider({ sessionFactory: makeFactory(session) });

    await provider.complete({ messages: [{ role: "user", content: "test" }] });

    expect(session.disposeMock).toHaveBeenCalledOnce();
  });

  // 14. complete() forwards thinking level false → "off"
  it("complete() maps thinking=false to thinkingLevel 'off' in factory options", async () => {
    const session = makeFakeSession({ textDeltas: [] });
    const captureOpts: { value?: PiSessionFactoryOptions } = {};
    const provider = new PiProvider({ sessionFactory: makeFactory(session, captureOpts) });

    await provider.complete(
      { messages: [{ role: "user", content: "test" }] },
      { thinking: false },
    );

    expect(captureOpts.value?.thinkingLevel).toBe("off");
  });

  // 15. complete() forwards thinking level true → "medium"
  it("complete() maps thinking=true to thinkingLevel 'medium' in factory options", async () => {
    const session = makeFakeSession({ textDeltas: [] });
    const captureOpts: { value?: PiSessionFactoryOptions } = {};
    const provider = new PiProvider({ sessionFactory: makeFactory(session, captureOpts) });

    await provider.complete(
      { messages: [{ role: "user", content: "test" }] },
      { thinking: true },
    );

    expect(captureOpts.value?.thinkingLevel).toBe("medium");
  });

  // 16. complete() forwards thinking level "high" → "high"
  it("complete() maps thinking='high' to thinkingLevel 'high' in factory options", async () => {
    const session = makeFakeSession({ textDeltas: [] });
    const captureOpts: { value?: PiSessionFactoryOptions } = {};
    const provider = new PiProvider({ sessionFactory: makeFactory(session, captureOpts) });

    await provider.complete(
      { messages: [{ role: "user", content: "test" }] },
      { thinking: "high" },
    );

    expect(captureOpts.value?.thinkingLevel).toBe("high");
  });

  // 17. complete() multi-turn history folded with labels
  it("complete() folds multi-turn context into Human/Assistant labels", async () => {
    const session = makeFakeSession({ textDeltas: [] });
    let promptReceived = "";
    const factory: PiSessionFactory = async () => {
      return {
        subscribe: session.subscribe.bind(session),
        async prompt(text: string) {
          promptReceived = text;
          await session.prompt(text);
        },
        dispose: session.dispose.bind(session),
      };
    };

    const provider = new PiProvider({ sessionFactory: factory });
    await provider.complete({
      messages: [
        { role: "user", content: "Question?" },
        { role: "assistant", content: "Answer." },
        { role: "user", content: "Follow-up?" },
      ],
    });

    expect(promptReceived).toContain("Human: Question?");
    expect(promptReceived).toContain("Assistant: Answer.");
    expect(promptReceived).toContain("Human: Follow-up?");
  });

  // 18. complete() system prompt included
  it("complete() includes system prompt in the sent prompt string", async () => {
    const session = makeFakeSession({ textDeltas: [] });
    let promptReceived = "";
    const factory: PiSessionFactory = async () => ({
      subscribe: session.subscribe.bind(session),
      async prompt(text: string) {
        promptReceived = text;
        await session.prompt(text);
      },
      dispose: session.dispose.bind(session),
    });

    const provider = new PiProvider({ sessionFactory: factory });
    await provider.complete({
      systemPrompt: "You are a legal assistant.",
      messages: [{ role: "user", content: "Hi" }],
    });

    expect(promptReceived).toContain("[System]");
    expect(promptReceived).toContain("You are a legal assistant.");
  });

  // 19. stream() yields start → text_delta × n → done
  it("stream() yields start, text_delta events, then done", async () => {
    const session = makeFakeSession({ textDeltas: ["Alpha", " Beta"] });
    const provider = new PiProvider({ sessionFactory: makeFactory(session) });

    const events = [];
    const gen = provider.stream({ messages: [{ role: "user", content: "test" }] });
    for await (const event of gen) {
      events.push(event);
    }

    const types = events.map((e) => e.type);
    expect(types[0]).toBe("start");
    expect(types).toContain("text_delta");
    expect(types[types.length - 1]).toBe("done");

    const deltas = events.filter((e) => e.type === "text_delta").map((e) => (e as { delta: string }).delta);
    expect(deltas).toEqual(["Alpha", " Beta"]);
  });

  // 20. stream() error when prompt throws
  it("stream() yields error event when session throws", async () => {
    const session = makeFakeSession({ throwOnPrompt: new Error("network failure") });
    const provider = new PiProvider({ sessionFactory: makeFactory(session) });

    const events = [];
    const gen = provider.stream({ messages: [{ role: "user", content: "test" }] });
    for await (const event of gen) {
      events.push(event);
    }

    const errorEvent = events.find((e) => e.type === "error");
    expect(errorEvent).toBeDefined();
    expect((errorEvent as { result: { errorMessage: string } }).result.errorMessage).toContain(
      "network failure",
    );
  });

  // ---------------------------------------------------------------------------
  // E1: Tool call surfacing and tool option passthrough
  // ---------------------------------------------------------------------------

  // 21. complete() surfaces toolCall blocks as WikiToolCall in content
  it("complete() maps Pi toolCall content blocks to WikiToolCall in result.content", async () => {
    const session = makeFakeSession({
      textDeltas: [],
      toolCalls: [{ id: "call-1", name: "read_file", arguments: { path: "/src/main.ts" } }],
      stopReason: "toolUse",
    });
    const provider = new PiProvider({ sessionFactory: makeFactory(session) });

    const result = await provider.complete({ messages: [{ role: "user", content: "read this" }] });

    expect(result.stopReason).toBe("tool_use");
    const toolBlock = result.content.find((b) => b.type === "tool_call");
    expect(toolBlock).toBeDefined();
    expect((toolBlock as { type: "tool_call"; id: string; name: string; arguments: Record<string, unknown> }).id).toBe("call-1");
    expect((toolBlock as { type: "tool_call"; name: string }).name).toBe("read_file");
    expect((toolBlock as { type: "tool_call"; arguments: Record<string, unknown> }).arguments).toEqual({ path: "/src/main.ts" });
  });

  // 22. complete() passes tools option to session factory
  it("complete() passes tools string[] to session factory options", async () => {
    const session = makeFakeSession({ textDeltas: ["ok"] });
    const captureOpts: { value?: PiSessionFactoryOptions } = {};
    const provider = new PiProvider({
      tools: ["read", "bash"],
      sessionFactory: makeFactory(session, captureOpts),
    });

    await provider.complete({ messages: [{ role: "user", content: "test" }] });

    expect(captureOpts.value?.tools).toEqual(["read", "bash"]);
  });

  // 23. complete() passes noTools option to session factory
  it("complete() passes noTools to session factory options", async () => {
    const session = makeFakeSession({ textDeltas: ["ok"] });
    const captureOpts: { value?: PiSessionFactoryOptions } = {};
    const provider = new PiProvider({
      noTools: "builtin",
      sessionFactory: makeFactory(session, captureOpts),
    });

    await provider.complete({ messages: [{ role: "user", content: "test" }] });

    expect(captureOpts.value?.noTools).toBe("builtin");
  });

  // 24. complete() defaults noTools to "all" when not specified
  it("complete() defaults noTools to 'all' when not specified in options", async () => {
    const session = makeFakeSession({ textDeltas: [] });
    const captureOpts: { value?: PiSessionFactoryOptions } = {};
    const provider = new PiProvider({ sessionFactory: makeFactory(session, captureOpts) });

    await provider.complete({ messages: [{ role: "user", content: "test" }] });

    expect(captureOpts.value?.noTools).toBe("all");
  });
});

describe("PiProvider — WikiProviderError on factory failure", () => {
  it("complete() returns error when sessionFactory throws WikiProviderError", async () => {
    const factory: PiSessionFactory = async () => {
      throw new WikiProviderError("pi", "SDK not installed");
    };

    const provider = new PiProvider({ sessionFactory: factory });
    const result = await provider.complete({
      messages: [{ role: "user", content: "test" }],
    });

    expect(result.stopReason).toBe("error");
    expect(result.errorMessage).toContain("SDK not installed");
  });
});
