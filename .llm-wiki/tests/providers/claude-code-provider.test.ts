import { describe, expect, it } from "vitest";
import type {
  ClaudeCodeClientLike,
  ClaudeCodeProviderOptions,
  ClaudeCodeResultMessage,
  ClaudeCodeSDKMessage,
} from "../../src/lib/providers/claude-code-provider.js";
import { ClaudeCodeProvider } from "../../src/lib/providers/claude-code-provider.js";
import type { PromptStreamEvent } from "../../src/lib/llm-provider.js";

// ---------------------------------------------------------------------------
// Fake client builder
// ---------------------------------------------------------------------------

type FakeOptions = {
  messages?: ClaudeCodeSDKMessage[];
  queryError?: Error;
};

function makeFakeClient(overrides: FakeOptions = {}): ClaudeCodeClientLike {
  return {
    query(_params) {
      if (overrides.queryError) throw overrides.queryError;
      const defaultMessages: ClaudeCodeSDKMessage[] = overrides.messages ?? [
        {
          type: "assistant",
          message: { content: [{ type: "text", text: "hello world" }] },
          session_id: "sess-1",
        },
        {
          type: "result",
          subtype: "success",
          is_error: false,
          result: "hello world",
          session_id: "sess-1",
          total_cost_usd: 0.001,
          usage: { input_tokens: 10, output_tokens: 5 },
        } satisfies ClaudeCodeResultMessage,
      ];
      return (async function* () {
        for (const m of defaultMessages) yield m;
      })();
    },
  };
}

function makeProvider(
  overrides: FakeOptions = {},
  providerOpts: Partial<ClaudeCodeProviderOptions> = {},
): ClaudeCodeProvider {
  return new ClaudeCodeProvider({
    clientFactory: () => Promise.resolve(makeFakeClient(overrides)),
    ...providerOpts,
  });
}

// ---------------------------------------------------------------------------
// Identity & capabilities
// ---------------------------------------------------------------------------

describe("ClaudeCodeProvider", () => {
  describe("identity", () => {
    it("has name 'claude_code'", () => {
      expect(new ClaudeCodeProvider().name).toBe("claude_code");
    });
  });

  describe("capabilities()", () => {
    it("reports streaming true, tools true, thinking false", () => {
      const caps = new ClaudeCodeProvider().capabilities();
      expect(caps.streaming).toBe(true);
      expect(caps.tools).toBe(true);
      expect(caps.thinking).toBe(false);
      expect(caps.vision).toBe(false);
      expect(caps.modelListing).toBe(false);
      expect(caps.caching).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // complete()
  // ---------------------------------------------------------------------------

  describe("complete()", () => {
    it("returns text from result message", async () => {
      const provider = makeProvider();
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.stopReason).toBe("stop");
      expect(result.text).toBe("hello world");
      expect(result.provider).toBe("claude_code");
    });

    it("uses default model 'claude-sonnet-4-5'", async () => {
      const provider = makeProvider();
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.model).toBe("claude-sonnet-4-5");
    });

    it("respects model override from PromptCallOptions", async () => {
      const provider = makeProvider();
      const result = await provider.complete(
        { messages: [{ role: "user", content: "hi" }] },
        { model: "claude-opus-4-5" },
      );
      expect(result.model).toBe("claude-opus-4-5");
    });

    it("respects model from provider options", async () => {
      const provider = makeProvider({}, { model: "claude-haiku-4-5" });
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.model).toBe("claude-haiku-4-5");
    });

    it("maps usage from result message", async () => {
      const provider = makeProvider();
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.usage?.input).toBe(10);
      expect(result.usage?.output).toBe(5);
      expect(result.usage?.totalTokens).toBe(15);
      expect(result.usage?.cost?.total).toBe(0.001);
    });

    it("returns error result on SDK error (is_error: true)", async () => {
      const provider = makeProvider({
        messages: [
          {
            type: "result",
            subtype: "error_during_execution",
            is_error: true,
            session_id: "s",
            total_cost_usd: 0,
            errors: ["something went wrong"],
          } satisfies ClaudeCodeResultMessage,
        ],
      });
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.stopReason).toBe("error");
      expect(result.errorMessage).toContain("something went wrong");
    });

    it("returns error when no result message received", async () => {
      const provider = makeProvider({
        messages: [
          {
            type: "assistant",
            message: { content: [{ type: "text", text: "partial" }] },
          },
        ],
      });
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.stopReason).toBe("error");
      expect(result.errorMessage).toContain("result message");
    });

    it("returns error result when query throws", async () => {
      const provider = makeProvider({ queryError: new Error("network failure") });
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.stopReason).toBe("error");
      expect(result.errorMessage).toContain("network failure");
    });

    it("handles assistant error field", async () => {
      const provider = makeProvider({
        messages: [
          { type: "assistant", message: { content: [] }, error: "authentication_failed" },
          {
            type: "result",
            subtype: "error_during_execution",
            is_error: true,
            session_id: "s",
            total_cost_usd: 0,
            errors: ["auth failed"],
          } satisfies ClaudeCodeResultMessage,
        ],
      });
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.stopReason).toBe("error");
      expect(result.errorMessage).toMatch(/authentication_failed/);
    });

    it("collapses multi-turn history into formatted prompt", async () => {
      let capturedPrompt = "";
      const client: ClaudeCodeClientLike = {
        query(params) {
          capturedPrompt = params.prompt;
          return (async function* () {
            yield {
              type: "result",
              subtype: "success",
              is_error: false,
              result: "ok",
              session_id: "s",
              total_cost_usd: 0,
              usage: { input_tokens: 1, output_tokens: 1 },
            } satisfies ClaudeCodeResultMessage;
          })();
        },
      };
      const provider = new ClaudeCodeProvider({
        clientFactory: () => Promise.resolve(client),
      });
      await provider.complete({
        messages: [
          { role: "user", content: "what is 2+2?" },
          { role: "assistant", content: "4" },
          { role: "user", content: "multiply by 3" },
        ],
      });
      expect(capturedPrompt).toContain("Human: what is 2+2?");
      expect(capturedPrompt).toContain("Assistant: 4");
      expect(capturedPrompt).toContain("Human: multiply by 3");
    });

    it("passes system prompt to SDK options", async () => {
      let capturedOptions: Record<string, unknown> = {};
      const client: ClaudeCodeClientLike = {
        query(params) {
          capturedOptions = params.options ?? {};
          return (async function* () {
            yield {
              type: "result",
              subtype: "success",
              is_error: false,
              result: "ok",
              session_id: "s",
              total_cost_usd: 0,
              usage: { input_tokens: 1, output_tokens: 1 },
            } satisfies ClaudeCodeResultMessage;
          })();
        },
      };
      const provider = new ClaudeCodeProvider({
        clientFactory: () => Promise.resolve(client),
      });
      await provider.complete({
        systemPrompt: "You are a legal expert.",
        messages: [{ role: "user", content: "question" }],
      });
      expect(capturedOptions.systemPrompt).toBe("You are a legal expert.");
    });

    it("passes resume session ID from metadata", async () => {
      let capturedOptions: Record<string, unknown> = {};
      const client: ClaudeCodeClientLike = {
        query(params) {
          capturedOptions = params.options ?? {};
          return (async function* () {
            yield {
              type: "result",
              subtype: "success",
              is_error: false,
              result: "ok",
              session_id: "s",
              total_cost_usd: 0,
              usage: { input_tokens: 1, output_tokens: 1 },
            } satisfies ClaudeCodeResultMessage;
          })();
        },
      };
      const provider = new ClaudeCodeProvider({
        clientFactory: () => Promise.resolve(client),
      });
      await provider.complete(
        { messages: [{ role: "user", content: "continue" }] },
        { metadata: { sessionId: "sess-abc-123" } },
      );
      expect(capturedOptions.resume).toBe("sess-abc-123");
    });
  });

  // ---------------------------------------------------------------------------
  // stream()
  // ---------------------------------------------------------------------------

  describe("stream()", () => {
    it("yields start, text_delta, done events", async () => {
      const provider = makeProvider();
      const events: PromptStreamEvent[] = [];
      const gen = provider.stream({ messages: [{ role: "user", content: "hi" }] });
      for await (const event of gen) {
        events.push(event);
      }

      expect(events[0].type).toBe("start");
      const deltas = events.filter((e) => e.type === "text_delta");
      expect(deltas.length).toBeGreaterThan(0);
      const done = events.find((e) => e.type === "done");
      expect(done).toBeDefined();
      if (done?.type === "done") {
        expect(done.result.text).toBe("hello world");
        expect(done.result.stopReason).toBe("stop");
      }
    });

    it("yields error event on error result", async () => {
      const provider = makeProvider({
        messages: [
          {
            type: "result",
            subtype: "error_during_execution",
            is_error: true,
            session_id: "s",
            total_cost_usd: 0,
            errors: ["boom"],
          } satisfies ClaudeCodeResultMessage,
        ],
      });
      const events: PromptStreamEvent[] = [];
      const gen = provider.stream({ messages: [{ role: "user", content: "hi" }] });
      for await (const event of gen) {
        events.push(event);
      }
      expect(events.some((e) => e.type === "error")).toBe(true);
    });

    it("yields error event on thrown exception", async () => {
      const provider = makeProvider({ queryError: new Error("timeout") });
      const events: PromptStreamEvent[] = [];
      for await (const event of provider.stream({ messages: [{ role: "user", content: "hi" }] })) {
        events.push(event);
      }
      expect(events.some((e) => e.type === "error")).toBe(true);
    });

    it("returns final PromptResult from generator", async () => {
      const provider = makeProvider();
      const gen = provider.stream({ messages: [{ role: "user", content: "hi" }] });
      let finalResult;
      while (true) {
        const { value, done } = await gen.next();
        if (done) {
          finalResult = value;
          break;
        }
      }
      expect((finalResult as PromptResult).text).toBe("hello world");
      expect((finalResult as PromptResult).provider).toBe("claude_code");
    });

    it("accumulates text from multiple assistant turns", async () => {
      const provider = makeProvider({
        messages: [
          {
            type: "assistant",
            message: { content: [{ type: "text", text: "Part 1. " }] },
          },
          {
            type: "assistant",
            message: { content: [{ type: "text", text: "Part 2." }] },
          },
          {
            type: "result",
            subtype: "success",
            is_error: false,
            result: "",
            session_id: "s",
            total_cost_usd: 0,
            usage: { input_tokens: 5, output_tokens: 10 },
          } satisfies ClaudeCodeResultMessage,
        ],
      });
      const events: PromptStreamEvent[] = [];
      for await (const e of provider.stream({ messages: [{ role: "user", content: "hi" }] })) {
        events.push(e);
      }
      const done = events.find((e) => e.type === "done");
      if (done?.type === "done") {
        expect(done.result.text).toBe("Part 1. Part 2.");
      }
    });
  });

  // ---------------------------------------------------------------------------
  // C2 — tool_use blocks surface as WikiToolCall
  // ---------------------------------------------------------------------------

  describe("tool_use blocks (C2)", () => {
    const toolUseMessages: ClaudeCodeSDKMessage[] = [
      {
        type: "assistant",
        message: {
          content: [
            { type: "text", text: "Let me search for that." },
            {
              type: "tool_use",
              id: "call-abc",
              name: "Bash",
              input: { command: "grep -r foo src/" },
            },
          ],
        },
      },
      {
        type: "result",
        subtype: "success",
        is_error: false,
        result: "Done",
        session_id: "s",
        total_cost_usd: 0,
        usage: { input_tokens: 5, output_tokens: 10 },
      } satisfies ClaudeCodeResultMessage,
    ];

    it("capabilities().tools is true (C2)", () => {
      expect(new ClaudeCodeProvider().capabilities().tools).toBe(true);
    });

    it("complete() surfaces tool_use blocks as WikiToolCall in content", async () => {
      const provider = makeProvider({ messages: toolUseMessages });
      const result = await provider.complete({ messages: [{ role: "user", content: "search" }] });

      const toolCalls = result.content.filter((b) => b.type === "tool_call");
      expect(toolCalls).toHaveLength(1);
      const tc = toolCalls[0];
      if (tc.type === "tool_call") {
        expect(tc.id).toBe("call-abc");
        expect(tc.name).toBe("Bash");
        expect(tc.arguments).toEqual({ command: "grep -r foo src/" });
      }
    });

    it("stream() emits tool_call_done events for tool_use blocks", async () => {
      const provider = makeProvider({ messages: toolUseMessages });
      const events: PromptStreamEvent[] = [];
      for await (const e of provider.stream({ messages: [{ role: "user", content: "search" }] })) {
        events.push(e);
      }

      const toolEvents = events.filter((e) => e.type === "tool_call_done");
      expect(toolEvents).toHaveLength(1);
      const te = toolEvents[0];
      if (te.type === "tool_call_done") {
        expect(te.toolCall.name).toBe("Bash");
        expect(te.toolCall.id).toBe("call-abc");
      }
    });

    it("complete() result.content includes both text and tool_call blocks", async () => {
      const provider = makeProvider({ messages: toolUseMessages });
      const result = await provider.complete({ messages: [{ role: "user", content: "search" }] });

      const textBlocks = result.content.filter((b) => b.type === "text");
      const toolBlocks = result.content.filter((b) => b.type === "tool_call");
      expect(textBlocks.length).toBeGreaterThanOrEqual(1);
      expect(toolBlocks).toHaveLength(1);
    });
  });

  // ---------------------------------------------------------------------------
  // C1 — bypassPermissions auto-sets allowDangerouslySkipPermissions
  // ---------------------------------------------------------------------------

  describe("permission safety (C1)", () => {
    it("bypassPermissions auto-sets allowDangerouslySkipPermissions: true", async () => {
      let capturedOptions: Record<string, unknown> = {};
      const client: ClaudeCodeClientLike = {
        query(params) {
          capturedOptions = params.options ?? {};
          return (async function* () {
            yield {
              type: "result",
              subtype: "success",
              is_error: false,
              result: "ok",
              session_id: "s",
              total_cost_usd: 0,
              usage: { input_tokens: 1, output_tokens: 1 },
            } satisfies ClaudeCodeResultMessage;
          })();
        },
      };
      const provider = new ClaudeCodeProvider({
        clientFactory: () => Promise.resolve(client),
        permissionMode: "bypassPermissions",
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(capturedOptions.allowDangerouslySkipPermissions).toBe(true);
    });

    it("default permissionMode (bypassPermissions) also auto-sets allowDangerouslySkipPermissions", async () => {
      let capturedOptions: Record<string, unknown> = {};
      const client: ClaudeCodeClientLike = {
        query(params) {
          capturedOptions = params.options ?? {};
          return (async function* () {
            yield {
              type: "result",
              subtype: "success",
              is_error: false,
              result: "ok",
              session_id: "s",
              total_cost_usd: 0,
              usage: { input_tokens: 1, output_tokens: 1 },
            } satisfies ClaudeCodeResultMessage;
          })();
        },
      };
      const provider = new ClaudeCodeProvider({
        clientFactory: () => Promise.resolve(client),
        // no permissionMode set → defaults to "bypassPermissions"
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(capturedOptions.permissionMode).toBe("bypassPermissions");
      expect(capturedOptions.allowDangerouslySkipPermissions).toBe(true);
    });

    it("non-bypass permissionMode does NOT set allowDangerouslySkipPermissions", async () => {
      let capturedOptions: Record<string, unknown> = {};
      const client: ClaudeCodeClientLike = {
        query(params) {
          capturedOptions = params.options ?? {};
          return (async function* () {
            yield {
              type: "result",
              subtype: "success",
              is_error: false,
              result: "ok",
              session_id: "s",
              total_cost_usd: 0,
              usage: { input_tokens: 1, output_tokens: 1 },
            } satisfies ClaudeCodeResultMessage;
          })();
        },
      };
      const provider = new ClaudeCodeProvider({
        clientFactory: () => Promise.resolve(client),
        permissionMode: "default",
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(capturedOptions.allowDangerouslySkipPermissions).toBeUndefined();
    });
  });

  // ---------------------------------------------------------------------------
  // B2 — new provider options pass through to SDK (mcpServers, tools, etc.)
  // ---------------------------------------------------------------------------

  describe("SDK option passthrough (B2)", () => {
    function makeCaptureClient(): { client: ClaudeCodeClientLike; captured: () => Record<string, unknown> } {
      let capturedOptions: Record<string, unknown> = {};
      const client: ClaudeCodeClientLike = {
        query(params) {
          capturedOptions = params.options ?? {};
          return (async function* () {
            yield {
              type: "result",
              subtype: "success",
              is_error: false,
              result: "ok",
              session_id: "s",
              total_cost_usd: 0,
              usage: { input_tokens: 1, output_tokens: 1 },
            } satisfies ClaudeCodeResultMessage;
          })();
        },
      };
      return { client, captured: () => capturedOptions };
    }

    it("forwards mcpServers to sdkOptions", async () => {
      const { client, captured } = makeCaptureClient();
      const provider = new ClaudeCodeProvider({
        clientFactory: () => Promise.resolve(client),
        mcpServers: {
          "my-server": { command: "node", args: ["./server.js"] },
        },
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(captured().mcpServers).toEqual({ "my-server": { command: "node", args: ["./server.js"] } });
    });

    it("forwards allowedTools to sdkOptions", async () => {
      const { client, captured } = makeCaptureClient();
      const provider = new ClaudeCodeProvider({
        clientFactory: () => Promise.resolve(client),
        allowedTools: ["Bash", "Read"],
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(captured().allowedTools).toEqual(["Bash", "Read"]);
    });

    it("forwards disallowedTools to sdkOptions", async () => {
      const { client, captured } = makeCaptureClient();
      const provider = new ClaudeCodeProvider({
        clientFactory: () => Promise.resolve(client),
        disallowedTools: ["WebFetch"],
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(captured().disallowedTools).toEqual(["WebFetch"]);
    });

    it("forwards tools preset to sdkOptions", async () => {
      const { client, captured } = makeCaptureClient();
      const provider = new ClaudeCodeProvider({
        clientFactory: () => Promise.resolve(client),
        tools: { type: "preset", preset: "claude_code" },
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(captured().tools).toEqual({ type: "preset", preset: "claude_code" });
    });

    it("forwards includePartialMessages to sdkOptions", async () => {
      const { client, captured } = makeCaptureClient();
      const provider = new ClaudeCodeProvider({
        clientFactory: () => Promise.resolve(client),
        includePartialMessages: true,
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(captured().includePartialMessages).toBe(true);
    });

    it("forwards additionalDirectories to sdkOptions", async () => {
      const { client, captured } = makeCaptureClient();
      const provider = new ClaudeCodeProvider({
        clientFactory: () => Promise.resolve(client),
        additionalDirectories: ["/extra/dir"],
      });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(captured().additionalDirectories).toEqual(["/extra/dir"]);
    });
  });
});
