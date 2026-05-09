import { describe, expect, it, vi } from "vitest";
import { CopilotProvider } from "../../src/lib/providers/copilot-provider.js";
import { WikiProviderError } from "../../src/lib/llm-provider.js";
import type { CopilotClientLike } from "../../src/lib/providers/copilot-provider.js";

function makeFakeClient(overrides: Partial<{
  sendResponse: { data: { content: string } } | null;
  sendError: Error;
  models: Array<{
    id: string;
    name: string;
    supports?: { vision?: boolean; reasoningEffort?: boolean };
    limits?: { max_context_window_tokens?: number };
  }>;
}> = {}): { client: CopilotClientLike; mocks: Record<string, ReturnType<typeof vi.fn>> } {
  const defaultResponse = { data: { content: "wiki answer" } };
  const resolvedResponse = "sendResponse" in overrides ? overrides.sendResponse : defaultResponse;
  const sendAndWait = overrides.sendError
    ? vi.fn().mockRejectedValue(overrides.sendError)
    : vi.fn().mockResolvedValue(resolvedResponse);

  const disconnect = vi.fn().mockResolvedValue(undefined);
  const start = vi.fn().mockResolvedValue(undefined);
  const stop = vi.fn().mockResolvedValue(undefined);
  const createSession = vi.fn(async () => ({ sendAndWait, disconnect }));
  const listModels = overrides.models !== undefined
    ? vi.fn().mockResolvedValue(overrides.models)
    : vi.fn().mockResolvedValue([]);

  return {
    client: { start, stop, createSession, listModels } as unknown as CopilotClientLike,
    mocks: { start, stop, createSession, sendAndWait, disconnect, listModels },
  };
}

describe("CopilotProvider", () => {
  it("has name 'copilot'", () => {
    const provider = new CopilotProvider();
    expect(provider.name).toBe("copilot");
  });

  describe("capabilities()", () => {
    it("returns streaming: true (native streaming supported)", () => {
      const provider = new CopilotProvider();
      expect(provider.capabilities().streaming).toBe(true);
    });

    it("returns modelListing: true", () => {
      const provider = new CopilotProvider();
      expect(provider.capabilities().modelListing).toBe(true);
    });

    it("returns tools: false (schema-only tools not wired)", () => {
      const provider = new CopilotProvider();
      expect(provider.capabilities().tools).toBe(false);
    });

    it("returns all capability flags", () => {
      const caps = new CopilotProvider().capabilities();
      expect(caps).toMatchObject({
        streaming: true,
        tools: false,
        thinking: false,
        vision: false,
        modelListing: true,
        caching: false,
      });
    });
  });

  describe("complete()", () => {
    it("returns PromptResult with text from sendAndWait", async () => {
      const { client, mocks } = makeFakeClient({ sendResponse: { data: { content: "extracted notes" } } });
      const provider = new CopilotProvider({ clientFactory: () => client });

      const result = await provider.complete({
        messages: [{ role: "user", content: "Extract decisions." }],
      });

      expect(result.text).toBe("extracted notes");
      expect(result.stopReason).toBe("stop");
      expect(result.provider).toBe("copilot");
      expect(result.content).toEqual([{ type: "text", text: "extracted notes" }]);
      expect(result.timestamp).toBeGreaterThan(0);
      expect(mocks.start).toHaveBeenCalledOnce();
      expect(mocks.sendAndWait).toHaveBeenCalledWith({ prompt: "Extract decisions." }, 300_000);
      expect(mocks.disconnect).toHaveBeenCalledOnce();
      expect(mocks.stop).toHaveBeenCalledOnce();
    });

    it("returns empty content array and stop when response is null", async () => {
      const { client } = makeFakeClient({ sendResponse: null });
      const provider = new CopilotProvider({ clientFactory: () => client });

      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });

      expect(result.text).toBe("");
      expect(result.content).toEqual([]);
      expect(result.stopReason).toBe("stop");
    });

    it("encodes sendAndWait error as PromptResult (does not throw)", async () => {
      const { client, mocks } = makeFakeClient({ sendError: new Error("sdk timeout") });
      const provider = new CopilotProvider({ clientFactory: () => client });

      const result = await provider.complete({ messages: [{ role: "user", content: "x" }] });

      expect(result.stopReason).toBe("error");
      expect(result.errorMessage).toBe("sdk timeout");
      expect(result.text).toBe("");
      expect(result.content).toEqual([]);
      expect(result.provider).toBe("copilot");
      expect(mocks.stop).toHaveBeenCalledOnce();
    });

    it("always calls disconnect and stop even when sendAndWait throws", async () => {
      const { client, mocks } = makeFakeClient({ sendError: new Error("boom") });
      const provider = new CopilotProvider({ clientFactory: () => client });

      await provider.complete({ messages: [{ role: "user", content: "x" }] });

      expect(mocks.disconnect).toHaveBeenCalledOnce();
      expect(mocks.stop).toHaveBeenCalledOnce();
    });

    it("forwards model option to createSession", async () => {
      const { client, mocks } = makeFakeClient();
      const provider = new CopilotProvider({ clientFactory: () => client });

      await provider.complete(
        { messages: [{ role: "user", content: "hi" }] },
        { model: "gpt-4.1" },
      );

      expect(mocks.createSession).toHaveBeenCalledWith(
        expect.objectContaining({ model: "gpt-4.1" }),
      );
    });

    it("forwards timeoutMs to sendAndWait", async () => {
      const { client, mocks } = makeFakeClient();
      const provider = new CopilotProvider({ clientFactory: () => client });

      await provider.complete(
        { messages: [{ role: "user", content: "hi" }] },
        { timeoutMs: 60_000 },
      );

      expect(mocks.sendAndWait).toHaveBeenCalledWith({ prompt: "hi" }, 60_000);
    });

    it("prepends systemPrompt to prompt", async () => {
      const { client, mocks } = makeFakeClient();
      const provider = new CopilotProvider({ clientFactory: () => client });

      await provider.complete({
        systemPrompt: "Be concise.",
        messages: [{ role: "user", content: "summarise" }],
      });

      expect(mocks.sendAndWait).toHaveBeenCalledWith(
        { prompt: "Be concise.\n\nsummarise" },
        300_000,
      );
    });

    it("onSessionStart hook returns wiki index when index.md exists", async () => {
      const { client, mocks } = makeFakeClient();

      const { mkdtempSync, writeFileSync, mkdirSync, rmSync } = await import("node:fs");
      const { tmpdir } = await import("node:os");
      const { join } = await import("node:path");

      const root = mkdtempSync(`${tmpdir()}/wiki-prov-`);
      try {
        mkdirSync(join(root, "knowledge"), { recursive: true });
        writeFileSync(join(root, "knowledge", "index.md"), "# Index");

        const provider = new CopilotProvider({ clientFactory: () => client, wikiRoot: root });
        await provider.complete({ messages: [{ role: "user", content: "hi" }] });

        const callArg = mocks.createSession.mock.calls[0][0] as { hooks?: { onSessionStart?: Function } };
        expect(callArg.hooks?.onSessionStart).toBeDefined();
        const hookResult = await callArg.hooks!.onSessionStart!(
          { source: "test", cwd: root, timestamp: Date.now() },
          { sessionId: "s1" },
        );
        expect(hookResult?.additionalContext).toContain("# Index");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it("onSessionStart hook caps wiki index at 32 KB", async () => {
      const { client, mocks } = makeFakeClient();

      const { mkdtempSync, writeFileSync, mkdirSync, rmSync } = await import("node:fs");
      const { tmpdir } = await import("node:os");
      const { join } = await import("node:path");

      const root = mkdtempSync(`${tmpdir()}/wiki-prov-cap-`);
      try {
        mkdirSync(join(root, "knowledge"), { recursive: true });
        // Write a 64 KB index file (larger than the 32 KB cap)
        writeFileSync(join(root, "knowledge", "index.md"), "x".repeat(64 * 1024));

        const provider = new CopilotProvider({ clientFactory: () => client, wikiRoot: root });
        await provider.complete({ messages: [{ role: "user", content: "hi" }] });

        const callArg = mocks.createSession.mock.calls[0][0] as { hooks?: { onSessionStart?: Function } };
        const hookResult = await callArg.hooks!.onSessionStart!(
          { source: "test", cwd: root, timestamp: Date.now() },
          { sessionId: "s1" },
        );
        // additionalContext must not exceed 32 KB + wrapper text + small overhead
        expect(Buffer.byteLength(hookResult?.additionalContext ?? "")).toBeLessThan(34 * 1024);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });


    it("onSessionStart hook returns null when index.md is missing", async () => {
      const { client, mocks } = makeFakeClient();
      const { mkdtempSync, rmSync } = await import("node:fs");
      const { tmpdir } = await import("node:os");

      const root = mkdtempSync(`${tmpdir()}/wiki-prov-noindex-`);
      try {
        const provider = new CopilotProvider({ clientFactory: () => client, wikiRoot: root });
        await provider.complete({ messages: [{ role: "user", content: "hi" }] });

        const callArg = mocks.createSession.mock.calls[0][0] as { hooks?: { onSessionStart?: Function } };
        const hookResult = await callArg.hooks!.onSessionStart!(
          { source: "test", cwd: root, timestamp: Date.now() },
          { sessionId: "s1" },
        );
        expect(hookResult).toBeNull();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  });

  describe("stream()", () => {
    it("yields start event first", async () => {
      const { client } = makeFakeClient({ sendResponse: { data: { content: "hello" } } });
      const provider = new CopilotProvider({ clientFactory: () => client });

      const gen = provider.stream({ messages: [{ role: "user", content: "hi" }] });
      const first = await gen.next();

      expect(first.done).toBe(false);
      expect(first.value).toMatchObject({ type: "start" });
    });

    it("yields text_delta event with response text", async () => {
      const { client } = makeFakeClient({ sendResponse: { data: { content: "my answer" } } });
      const provider = new CopilotProvider({ clientFactory: () => client });

      const events: unknown[] = [];
      const gen = provider.stream({ messages: [{ role: "user", content: "hi" }] });
      for await (const event of gen) {
        events.push(event);
      }

      const textDelta = events.find((e) => (e as { type: string }).type === "text_delta");
      expect(textDelta).toMatchObject({ type: "text_delta", delta: "my answer", contentIndex: 0 });
    });

    it("yields done event with full PromptResult", async () => {
      const { client } = makeFakeClient({ sendResponse: { data: { content: "done text" } } });
      const provider = new CopilotProvider({ clientFactory: () => client });

      const events: unknown[] = [];
      const gen = provider.stream({ messages: [{ role: "user", content: "hi" }] });
      for await (const event of gen) {
        events.push(event);
      }

      const done = events.find((e) => (e as { type: string }).type === "done") as { type: string; result: { text: string; provider: string } };
      expect(done).toBeDefined();
      expect(done.result.text).toBe("done text");
      expect(done.result.provider).toBe("copilot");
    });

    it("yields error event (not throw) when complete() fails", async () => {
      const { client } = makeFakeClient({ sendError: new Error("network down") });
      const provider = new CopilotProvider({ clientFactory: () => client });

      const events: unknown[] = [];
      const gen = provider.stream({ messages: [{ role: "user", content: "hi" }] });
      for await (const event of gen) {
        events.push(event);
      }

      const errorEvent = events.find((e) => (e as { type: string }).type === "error") as { type: string; result: { errorMessage: string } };
      expect(errorEvent).toBeDefined();
      expect(errorEvent.result.errorMessage).toBe("network down");
    });
  });

  describe("listModels()", () => {
    it("returns WikiModelInfo array from SDK", async () => {
      const sdkModels = [
        { id: "gpt-4.1", name: "GPT-4.1", supports: { vision: false, reasoningEffort: false }, limits: { max_context_window_tokens: 128_000 } },
        { id: "gpt-4o", name: "GPT-4o", supports: { vision: true, reasoningEffort: false }, limits: { max_context_window_tokens: 128_000 } },
      ];
      const { client, mocks } = makeFakeClient({ models: sdkModels });
      const provider = new CopilotProvider({ clientFactory: () => client });

      const models = await provider.listModels();

      expect(models).toHaveLength(2);
      expect(models[0]).toMatchObject({ id: "gpt-4.1", name: "GPT-4.1", contextWindow: 128_000 });
      expect(models[0]?.input).toEqual(["text"]);
      expect(models[1]?.input).toContain("image");
      expect(mocks.start).toHaveBeenCalledOnce();
      expect(mocks.stop).toHaveBeenCalledOnce();
    });

    it("throws WikiProviderError when SDK client has no listModels()", async () => {
      const { client } = makeFakeClient();
      (client as unknown as Record<string, unknown>).listModels = undefined;
      const provider = new CopilotProvider({ clientFactory: () => client });

      await expect(provider.listModels()).rejects.toBeInstanceOf(WikiProviderError);
      await expect(provider.listModels()).rejects.toThrow(/listModels is not supported/);
    });
  });

  // ---------------------------------------------------------------------------
  // A3 — new session options forward to createSession config
  // ---------------------------------------------------------------------------

  describe("session config options (A3)", () => {
    function makeCaptureClient(): { client: CopilotClientLike; capturedConfig: () => Record<string, unknown> } {
      let capturedConfig: Record<string, unknown> = {};
      const session = {
        sendAndWait: vi.fn().mockResolvedValue({ data: { content: "ok" } }),
        disconnect: vi.fn().mockResolvedValue(undefined),
      };
      const client: CopilotClientLike = {
        start: vi.fn().mockResolvedValue(undefined),
        stop: vi.fn().mockResolvedValue(undefined),
        createSession: vi.fn(async (cfg) => { capturedConfig = cfg as Record<string, unknown>; return session; }),
      };
      return { client, capturedConfig: () => capturedConfig };
    }

    it("forwards availableTools to createSession", async () => {
      const { client, capturedConfig } = makeCaptureClient();
      const provider = new CopilotProvider({
        clientFactory: () => client,
        availableTools: ["GitHub_ReadFile", "GitHub_CreateFile"],
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(capturedConfig().availableTools).toEqual(["GitHub_ReadFile", "GitHub_CreateFile"]);
    });

    it("forwards excludedTools to createSession", async () => {
      const { client, capturedConfig } = makeCaptureClient();
      const provider = new CopilotProvider({
        clientFactory: () => client,
        excludedTools: ["GitHub_DeleteFile"],
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(capturedConfig().excludedTools).toEqual(["GitHub_DeleteFile"]);
    });

    it("forwards mcpServers to createSession", async () => {
      const { client, capturedConfig } = makeCaptureClient();
      const provider = new CopilotProvider({
        clientFactory: () => client,
        mcpServers: {
          docs: { type: "stdio" as const, command: "node", args: ["./server.js"] },
        },
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(capturedConfig().mcpServers).toEqual({
        docs: { type: "stdio", command: "node", args: ["./server.js"] },
      });
    });

    it("forwards workingDirectory to createSession", async () => {
      const { client, capturedConfig } = makeCaptureClient();
      const provider = new CopilotProvider({
        clientFactory: () => client,
        workingDirectory: "/home/user/project",
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(capturedConfig().workingDirectory).toBe("/home/user/project");
    });

    it("forwards enableConfigDiscovery to createSession", async () => {
      const { client, capturedConfig } = makeCaptureClient();
      const provider = new CopilotProvider({
        clientFactory: () => client,
        enableConfigDiscovery: true,
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(capturedConfig().enableConfigDiscovery).toBe(true);
    });

    it("forwards skillDirectories to createSession", async () => {
      const { client, capturedConfig } = makeCaptureClient();
      const provider = new CopilotProvider({
        clientFactory: () => client,
        skillDirectories: ["/skills"],
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(capturedConfig().skillDirectories).toEqual(["/skills"]);
    });
  });

  // ---------------------------------------------------------------------------
  // A4 / B1 — native streaming via send() + on()
  // ---------------------------------------------------------------------------

  describe("native streaming (A4/B1)", () => {
    function makeStreamingClient(events: Array<{ type: string; data?: Record<string, unknown> }>) {
      const handlers: Record<string, Array<(ev: { type: string; data?: Record<string, unknown> }) => void>> = {};

      const session = {
        sendAndWait: vi.fn().mockResolvedValue({ data: { content: "fallback" } }),
        disconnect: vi.fn().mockResolvedValue(undefined),
        send: vi.fn(async () => {
          // Fire all events asynchronously
          setImmediate(() => {
            for (const ev of events) {
              (handlers[ev.type] ?? []).forEach((h) => h(ev));
            }
          });
          return "req-1";
        }),
        on: vi.fn((eventType: string, handler: (ev: { type: string; data?: Record<string, unknown> }) => void) => {
          handlers[eventType] ??= [];
          handlers[eventType].push(handler);
          return () => {
            handlers[eventType] = handlers[eventType].filter((h) => h !== handler);
          };
        }),
      };

      const client: CopilotClientLike = {
        start: vi.fn().mockResolvedValue(undefined),
        stop: vi.fn().mockResolvedValue(undefined),
        createSession: vi.fn().mockResolvedValue(session),
      };

      return { client, session };
    }

    it("uses native send()+on() streaming when available", async () => {
      const { client } = makeStreamingClient([
        { type: "assistant.message_delta", data: { deltaContent: "Hello " } },
        { type: "assistant.message_delta", data: { deltaContent: "world!" } },
        { type: "session.idle" },
      ]);
      const provider = new CopilotProvider({ clientFactory: () => client });

      const events: unknown[] = [];
      for await (const e of provider.stream({ messages: [{ role: "user", content: "hi" }] })) {
        events.push(e);
      }

      const deltas = events.filter((e) => (e as { type: string }).type === "text_delta");
      expect(deltas).toHaveLength(2);
      expect((deltas[0] as { delta: string }).delta).toBe("Hello ");
      expect((deltas[1] as { delta: string }).delta).toBe("world!");
    });

    it("native stream emits done event with accumulated text", async () => {
      const { client } = makeStreamingClient([
        { type: "assistant.message_delta", data: { deltaContent: "Done text" } },
        { type: "session.idle" },
      ]);
      const provider = new CopilotProvider({ clientFactory: () => client });

      const events: unknown[] = [];
      for await (const e of provider.stream({ messages: [{ role: "user", content: "hi" }] })) {
        events.push(e);
      }

      const done = events.find((e) => (e as { type: string }).type === "done") as { result: { text: string } } | undefined;
      expect(done?.result.text).toBe("Done text");
    });

    it("native stream maps external_tool.requested to tool_call_done (B1)", async () => {
      const { client } = makeStreamingClient([
        {
          type: "external_tool.requested",
          data: {
            toolName: "SearchFiles",
            toolCallId: "tc-1",
            arguments: { query: "foo" },
            requestId: "req-1",
            sessionId: "s-1",
          },
        },
        { type: "session.idle" },
      ]);
      const provider = new CopilotProvider({ clientFactory: () => client });

      const events: unknown[] = [];
      for await (const e of provider.stream({ messages: [{ role: "user", content: "search" }] })) {
        events.push(e);
      }

      const toolEvents = events.filter((e) => (e as { type: string }).type === "tool_call_done");
      expect(toolEvents).toHaveLength(1);
      const te = toolEvents[0] as { type: string; toolCall: { name: string; id: string; arguments: Record<string, unknown> } };
      expect(te.toolCall.name).toBe("SearchFiles");
      expect(te.toolCall.id).toBe("tc-1");
      expect(te.toolCall.arguments).toEqual({ query: "foo" });
    });

    it("native stream sets streaming:true in session config", async () => {
      let capturedConfig: Record<string, unknown> = {};
      const session = {
        sendAndWait: vi.fn().mockResolvedValue({ data: { content: "ok" } }),
        disconnect: vi.fn().mockResolvedValue(undefined),
        send: vi.fn(async () => { setImmediate(() => {}); return ""; }),
        on: vi.fn((_type: string, _handler: unknown) => () => {}),
      };
      const client: CopilotClientLike = {
        start: vi.fn().mockResolvedValue(undefined),
        stop: vi.fn().mockResolvedValue(undefined),
        createSession: vi.fn(async (cfg) => { capturedConfig = cfg as Record<string, unknown>; return session; }),
      };

      // Fire idle so the stream terminates
      const origSend = session.send;
      session.send = vi.fn(async () => {
        setTimeout(() => {
          const handlers = (session.on as ReturnType<typeof vi.fn>).mock.calls
            .filter(([t]: [string]) => t === "session.idle")
            .map(([, h]: [string, (ev: unknown) => void]) => h);
          handlers.forEach((h) => h({ type: "session.idle" }));
        }, 0);
        return origSend();
      });

      const provider = new CopilotProvider({ clientFactory: () => client });
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      for await (const _ of provider.stream({ messages: [{ role: "user", content: "hi" }] })) { /* drain */ }

      expect(capturedConfig.streaming).toBe(true);
    });
  });
});
