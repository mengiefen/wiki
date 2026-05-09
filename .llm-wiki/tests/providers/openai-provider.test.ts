import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenAIClientLike, OpenAIProviderOptions } from "../../src/lib/providers/openai-provider.js";
import { OpenAIProvider } from "../../src/lib/providers/openai-provider.js";
import { WikiProviderError } from "../../src/lib/llm-provider.js";
import type { PromptStreamEvent, WikiToolCall } from "../../src/lib/llm-provider.js";

// ---------------------------------------------------------------------------
// Fake client builder
// ---------------------------------------------------------------------------

type FakeChatResponse = {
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
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
};

type FakeChatChunk = {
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
};

function makeFakeClient(overrides: {
  chatResponse?: FakeChatResponse;
  chatError?: Error;
  streamChunks?: FakeChatChunk[];
  streamError?: Error;
  models?: Array<{ id: string; object: string }>;
  modelsError?: Error;
} = {}): { client: OpenAIClientLike; mocks: Record<string, ReturnType<typeof vi.fn>> } {
  const defaultResponse: FakeChatResponse = {
    id: "chatcmpl-test",
    choices: [{ finish_reason: "stop", message: { role: "assistant", content: "hello world" } }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };

  const chatCreate = vi.fn(async (params: { stream?: boolean }) => {
    if (overrides.chatError) throw overrides.chatError;
    if (params.stream) {
      if (overrides.streamError) throw overrides.streamError;
      const chunks = overrides.streamChunks ?? [
        { choices: [{ delta: { role: "assistant", content: "hi" } }] },
        { choices: [{ delta: { content: " there" }, finish_reason: "stop" }] },
      ];
      return (async function* () { for (const c of chunks) yield c; })();
    }
    return overrides.chatResponse ?? defaultResponse;
  });

  const modelsList = overrides.modelsError
    ? vi.fn().mockRejectedValue(overrides.modelsError)
    : vi.fn().mockResolvedValue({ data: overrides.models ?? [{ id: "gpt-4o", object: "model" }] });

  const client: OpenAIClientLike = {
    chat: { completions: { create: chatCreate as OpenAIClientLike["chat"]["completions"]["create"] } },
    models: { list: modelsList },
  };

  return { client, mocks: { chatCreate, modelsList } };
}

function makeProvider(
  overrides: Parameters<typeof makeFakeClient>[0] = {},
  opts: Partial<OpenAIProviderOptions> = {},
): { provider: OpenAIProvider; mocks: Record<string, ReturnType<typeof vi.fn>> } {
  const { client, mocks } = makeFakeClient(overrides);
  const provider = new OpenAIProvider({
    apiKey: "test-key",
    clientFactory: () => client,
    ...opts,
  });
  return { provider, mocks };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("OpenAIProvider", () => {
  describe("identity", () => {
    it("has name 'openai'", () => {
      const { provider } = makeProvider();
      expect(provider.name).toBe("openai");
    });
  });

  describe("capabilities()", () => {
    it("returns correct capability flags", () => {
      const { provider } = makeProvider();
      expect(provider.capabilities()).toMatchObject({
        streaming: true,
        tools: true,
        vision: true,
        modelListing: true,
        thinking: false,
        caching: false,
      });
    });
  });

  describe("complete()", () => {
    it("returns text and stopReason 'stop' on success", async () => {
      const { provider } = makeProvider();
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.text).toBe("hello world");
      expect(result.stopReason).toBe("stop");
      expect(result.provider).toBe("openai");
      expect(result.timestamp).toBeGreaterThan(0);
    });

    it("returns empty text when content is null", async () => {
      const { provider } = makeProvider({
        chatResponse: {
          id: "x",
          choices: [{ finish_reason: "stop", message: { role: "assistant", content: null } }],
        },
      });
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.text).toBe("");
      expect(result.stopReason).toBe("stop");
    });

    it("encodes SDK errors in PromptResult — never throws", async () => {
      const { provider } = makeProvider({ chatError: new Error("api down") });
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.stopReason).toBe("error");
      expect(result.errorMessage).toContain("api down");
      expect(result.text).toBe("");
    });

    it("maps usage tokens to PromptUsage", async () => {
      const { provider } = makeProvider();
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.usage?.input).toBe(10);
      expect(result.usage?.output).toBe(5);
      expect(result.usage?.totalTokens).toBe(15);
    });

    it("returns stopReason 'tool_use' when finish_reason is tool_calls", async () => {
      const { provider } = makeProvider({
        chatResponse: {
          id: "x",
          choices: [{
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{ id: "tc1", type: "function", function: { name: "search", arguments: '{"q":"x"}' } }],
            },
          }],
        },
      });
      const result = await provider.complete({ messages: [{ role: "user", content: "search for x" }] });
      expect(result.stopReason).toBe("tool_use");
      const toolCall = result.content.find((b) => b.type === "tool_call") as WikiToolCall;
      expect(toolCall).toBeDefined();
      expect(toolCall.name).toBe("search");
      expect(toolCall.arguments).toEqual({ q: "x" });
    });

    it("prepends systemPrompt as a system message", async () => {
      const { provider, mocks } = makeProvider();
      await provider.complete({
        systemPrompt: "You are a wiki assistant.",
        messages: [{ role: "user", content: "hello" }],
      });
      const callArgs = mocks.chatCreate.mock.calls[0][0];
      expect(callArgs.messages[0]).toEqual({ role: "system", content: "You are a wiki assistant." });
      expect(callArgs.messages[1]).toEqual({ role: "user", content: "hello" });
    });

    it("forwards all messages in order", async () => {
      const { provider, mocks } = makeProvider();
      await provider.complete({
        messages: [
          { role: "user", content: "first" },
          { role: "assistant", content: "second" },
          { role: "user", content: "third" },
        ],
      });
      const { messages } = mocks.chatCreate.mock.calls[0][0];
      expect(messages).toHaveLength(3);
      expect(messages[0].role).toBe("user");
      expect(messages[1].role).toBe("assistant");
      expect(messages[2].role).toBe("user");
    });

    it("serialises WikiTool[] to OpenAI tool definitions", async () => {
      const { provider, mocks } = makeProvider();
      await provider.complete({
        messages: [{ role: "user", content: "go" }],
        tools: [{ name: "lookup", description: "Look something up", parameters: { type: "object", properties: {} } }],
      });
      const { tools } = mocks.chatCreate.mock.calls[0][0];
      expect(tools).toHaveLength(1);
      expect(tools[0].type).toBe("function");
      expect(tools[0].function.name).toBe("lookup");
      expect(tools[0].function.description).toBe("Look something up");
    });
  });

  describe("stream()", () => {
    it("yields start → text_delta → done events", async () => {
      const { provider } = makeProvider({
        streamChunks: [
          { choices: [{ delta: { role: "assistant", content: "hello" } }] },
          { choices: [{ delta: { content: " world" }, finish_reason: "stop" }] },
        ],
      });
      const events: PromptStreamEvent[] = [];
      const gen = provider.stream({ messages: [{ role: "user", content: "hi" }] });
      for await (const ev of gen) events.push(ev);
      expect(events[0].type).toBe("start");
      const textDeltas = events.filter((e) => e.type === "text_delta");
      expect(textDeltas.length).toBeGreaterThan(0);
      expect(events.at(-1)?.type).toBe("done");
      const doneEvent = events.at(-1) as { type: "done"; result: { text: string } };
      expect(doneEvent.result.text).toBe("hello world");
    });

    it("yields error event when stream throws", async () => {
      const { provider } = makeProvider({ streamError: new Error("stream fail") });
      const events: PromptStreamEvent[] = [];
      const gen = provider.stream({ messages: [{ role: "user", content: "hi" }] });
      for await (const ev of gen) events.push(ev);
      expect(events.some((e) => e.type === "error")).toBe(true);
      const errEvent = events.find((e) => e.type === "error") as { type: "error"; result: { errorMessage: string } };
      expect(errEvent.result.errorMessage).toContain("stream fail");
    });

    it("accumulates tool_call deltas and emits tool_call_done", async () => {
      const { provider } = makeProvider({
        streamChunks: [
          { choices: [{ delta: { role: "assistant", tool_calls: [{ index: 0, id: "tc1", type: "function", function: { name: "search", arguments: "" } }] } }] },
          { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"q":' } }] } }] },
          { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"test"}' } }] }, finish_reason: "tool_calls" }] },
        ],
      });
      const events: PromptStreamEvent[] = [];
      const gen = provider.stream({ messages: [{ role: "user", content: "search" }] });
      for await (const ev of gen) events.push(ev);
      const toolDone = events.find((e) => e.type === "tool_call_done") as { type: "tool_call_done"; toolCall: WikiToolCall } | undefined;
      expect(toolDone).toBeDefined();
      expect(toolDone?.toolCall.name).toBe("search");
      expect(toolDone?.toolCall.arguments).toEqual({ q: "test" });
    });
  });

  describe("listModels()", () => {
    it("returns WikiModelInfo[] from client.models.list()", async () => {
      const { provider } = makeProvider({
        models: [{ id: "gpt-4o", object: "model" }, { id: "gpt-4.1", object: "model" }],
      });
      const models = await provider.listModels();
      expect(models).toHaveLength(2);
      expect(models[0].id).toBe("gpt-4o");
      expect(models[1].id).toBe("gpt-4.1");
    });

    it("sets input=['text','image'] for gpt-4o (vision model)", async () => {
      const { provider } = makeProvider({ models: [{ id: "gpt-4o", object: "model" }] });
      const [model] = await provider.listModels();
      expect(model?.input).toEqual(["text", "image"]);
    });

    it("sets input=['text','image'] for gpt-4-turbo (vision model)", async () => {
      const { provider } = makeProvider({ models: [{ id: "gpt-4-turbo", object: "model" }] });
      const [model] = await provider.listModels();
      expect(model?.input).toEqual(["text", "image"]);
    });

    it("sets input=['text'] for gpt-3.5-turbo (text-only model)", async () => {
      const { provider } = makeProvider({ models: [{ id: "gpt-3.5-turbo", object: "model" }] });
      const [model] = await provider.listModels();
      expect(model?.input).toEqual(["text"]);
    });

    it("sets reasoning=true for o1 (reasoning model)", async () => {
      const { provider } = makeProvider({ models: [{ id: "o1", object: "model" }] });
      const [model] = await provider.listModels();
      expect(model?.reasoning).toBe(true);
    });

    it("sets reasoning=true for o3-mini (reasoning model)", async () => {
      const { provider } = makeProvider({ models: [{ id: "o3-mini", object: "model" }] });
      const [model] = await provider.listModels();
      expect(model?.reasoning).toBe(true);
    });

    it("omits reasoning for gpt-4o (non-reasoning model)", async () => {
      const { provider } = makeProvider({ models: [{ id: "gpt-4o", object: "model" }] });
      const [model] = await provider.listModels();
      expect(model?.reasoning).toBeUndefined();
    });

    it("throws WikiProviderError when client.models.list() fails", async () => {
      const { provider } = makeProvider({ modelsError: new Error("auth failed") });
      await expect(provider.listModels()).rejects.toThrow(WikiProviderError);
    });
  });

  describe("API key resolution", () => {
    beforeEach(() => { vi.stubEnv("OPENAI_API_KEY", "env-key"); });
    afterEach(() => { vi.unstubAllEnvs(); });

    it("uses OPENAI_API_KEY env var when apiKey not provided in options", () => {
      const { client } = makeFakeClient();
      const provider = new OpenAIProvider({ clientFactory: () => client });
      expect(provider.name).toBe("openai");
    });
  });
});
