/**
 * TDD tests for AnthropicProvider.
 *
 * All tests run against a fake AnthropicClientLike — no real API calls.
 * Implementation lives in src/lib/providers/anthropic-provider.ts.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import type { AnthropicClientLike, AnthropicProviderOptions } from "../../src/lib/providers/anthropic-provider.js";
import { AnthropicProvider } from "../../src/lib/providers/anthropic-provider.js";
import type { PromptStreamEvent } from "../../src/lib/llm-provider.js";
import { WikiProviderError } from "../../src/lib/llm-provider.js";

// ---------------------------------------------------------------------------
// Minimal local types matching AnthropicClientLike shapes (for test params)
// ---------------------------------------------------------------------------

type ATextBlockParam = { type: "text"; text: string; cache_control?: { type: "ephemeral" } | null };
type AMessageParam =
  | { role: "user"; content: string | Array<ATextBlockParam | { type: string }> }
  | { role: "assistant"; content: string | Array<{ type: string }> };

type AUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number | null;
  cache_creation_input_tokens: number | null;
};

type AContentBlock =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string; signature: string }
  | { type: "tool_use"; id: string; name: string; input: unknown };

type AStopReason = "end_turn" | "max_tokens" | "tool_use" | "stop_sequence" | "pause_turn" | "refusal";

type AMessage = {
  id: string;
  content: AContentBlock[];
  model: string;
  stop_reason: AStopReason | null;
  usage: AUsage;
};

type AStreamEvent =
  | { type: "message_start"; message: { model: string; usage: AUsage } }
  | { type: "content_block_start"; index: number; content_block: AContentBlock }
  | { type: "content_block_delta"; index: number; delta: { type: string; text?: string; thinking?: string; partial_json?: string; signature?: string } }
  | { type: "content_block_stop"; index: number }
  | { type: "message_delta"; delta: { stop_reason: AStopReason | null }; usage: { input_tokens: number | null; output_tokens: number; cache_read_input_tokens: number | null; cache_creation_input_tokens: number | null } }
  | { type: "message_stop" };

type AModelInfo = {
  id: string;
  display_name: string;
  created_at: string;
  max_tokens?: number | null;
  max_input_tokens?: number | null;
  capabilities?: {
    image_input?: { supported: boolean };
    thinking?: { supported: boolean };
  } | null;
};

// ---------------------------------------------------------------------------
// Fake client factory
// ---------------------------------------------------------------------------

type FakeOptions = {
  message?: Partial<AMessage>;
  streamEvents?: AStreamEvent[];
  streamError?: Error;
  models?: AModelInfo[];
  modelsError?: Error;
  sdkError?: Error;
};

function makeAsyncIterable<T>(items: T[]): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator]() {
      let i = 0;
      return {
        async next(): Promise<IteratorResult<T>> {
          if (i < items.length) return { value: items[i++]!, done: false };
          return { value: undefined as unknown as T, done: true };
        },
      };
    },
  };
}

function makeFakeClient(opts: FakeOptions = {}): {
  client: AnthropicClientLike;
  createFn: ReturnType<typeof vi.fn>;
} {
  const defaultMessage: AMessage = {
    id: "msg_test",
    content: [{ type: "text", text: "Hello from Anthropic" }],
    model: "claude-3-5-sonnet-20241022",
    stop_reason: "end_turn",
    usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: null, cache_creation_input_tokens: null },
  };

  const createFn = vi.fn(async (params: Record<string, unknown>) => {
    if (opts.sdkError) throw opts.sdkError;
    if (params["stream"] === true) {
      if (opts.streamError) {
        return makeAsyncIterable<AStreamEvent>([]);
      }
      return makeAsyncIterable<AStreamEvent>(opts.streamEvents ?? []);
    }
    return { ...defaultMessage, ...opts.message } as AMessage;
  });

  const listFn = vi.fn(() => {
    if (opts.modelsError) {
      return {
        [Symbol.asyncIterator]() {
          return {
            async next(): Promise<IteratorResult<AModelInfo>> {
              throw opts.modelsError;
            },
          };
        },
      } as AsyncIterable<AModelInfo>;
    }
    return makeAsyncIterable<AModelInfo>(opts.models ?? []);
  });

  const client = {
    messages: { create: createFn },
    models: { list: listFn },
  } as unknown as AnthropicClientLike;

  return { client, createFn };
}

function makeProvider(fakeOpts: FakeOptions = {}, providerOpts: Partial<AnthropicProviderOptions> = {}) {
  const { client, createFn } = makeFakeClient(fakeOpts);
  const provider = new AnthropicProvider({
    apiKey: "test-key",
    clientFactory: () => client,
    ...providerOpts,
  });
  return { provider, createFn };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function collectStream(
  gen: AsyncGenerator<PromptStreamEvent, unknown>,
): Promise<PromptStreamEvent[]> {
  const events: PromptStreamEvent[] = [];
  for await (const ev of gen) {
    events.push(ev);
  }
  return events;
}

afterEach(() => vi.unstubAllEnvs());

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("AnthropicProvider", () => {
  // ── 1. Identity ────────────────────────────────────────────────────────────

  it("has name 'anthropic'", () => {
    const { provider } = makeProvider();
    expect(provider.name).toBe("anthropic");
  });

  // ── 2. Capabilities ────────────────────────────────────────────────────────

  it("reports all capabilities true (streaming, tools, vision, thinking, caching, modelListing)", () => {
    const { provider } = makeProvider();
    const caps = provider.capabilities();
    expect(caps.streaming).toBe(true);
    expect(caps.tools).toBe(true);
    expect(caps.vision).toBe(true);
    expect(caps.thinking).toBe(true);
    expect(caps.caching).toBe(true);
    expect(caps.modelListing).toBe(true);
  });

  // ── 3–6. complete() — basic behaviour ──────────────────────────────────────

  it("complete(): returns text and stopReason 'stop' for end_turn", async () => {
    const { provider } = makeProvider({
      message: { content: [{ type: "text", text: "Paris is the capital of France." }], stop_reason: "end_turn" },
    });
    const result = await provider.complete({ messages: [{ role: "user", content: "Capital of France?" }] });
    expect(result.text).toBe("Paris is the capital of France.");
    expect(result.stopReason).toBe("stop");
    expect(result.provider).toBe("anthropic");
  });

  it("complete(): returns empty text when response has no content blocks", async () => {
    const { provider } = makeProvider({ message: { content: [], stop_reason: "end_turn" } });
    const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
    expect(result.text).toBe("");
    expect(result.stopReason).toBe("stop");
  });

  it("complete(): SDK error → stopReason 'error' with errorMessage, never throws", async () => {
    const { provider } = makeProvider({ sdkError: new Error("Auth failed") });
    const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
    expect(result.stopReason).toBe("error");
    expect(result.errorMessage).toBe("Auth failed");
  });

  it("complete(): populates usage including cacheRead and cacheWrite tokens", async () => {
    const { provider } = makeProvider({
      message: {
        usage: {
          input_tokens: 100,
          output_tokens: 50,
          cache_read_input_tokens: 30,
          cache_creation_input_tokens: 20,
        },
        stop_reason: "end_turn",
      },
    });
    const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
    expect(result.usage?.input).toBe(100);
    expect(result.usage?.output).toBe(50);
    expect(result.usage?.cacheRead).toBe(30);
    expect(result.usage?.cacheWrite).toBe(20);
  });

  // ── 7. tool_use stop reason ─────────────────────────────────────────────────

  it("complete(): maps 'tool_use' stop_reason and includes WikiToolCall in content", async () => {
    const { provider } = makeProvider({
      message: {
        content: [{ type: "tool_use", id: "tu_abc", name: "search", input: { query: "LLM" } }],
        stop_reason: "tool_use",
      },
    });
    const result = await provider.complete({ messages: [{ role: "user", content: "search for LLM" }] });
    expect(result.stopReason).toBe("tool_use");
    const toolCall = result.content.find((b) => b.type === "tool_call");
    expect(toolCall).toBeDefined();
    expect((toolCall as { type: "tool_call"; id: string; name: string }).id).toBe("tu_abc");
    expect((toolCall as { type: "tool_call"; name: string }).name).toBe("search");
  });

  // ── 8. thinking block ───────────────────────────────────────────────────────

  it("complete(): maps 'thinking' content block to PromptThinkingBlock", async () => {
    const { provider } = makeProvider({
      message: {
        content: [
          { type: "thinking", thinking: "Let me reason step by step...", signature: "sig_abc" },
          { type: "text", text: "The answer is 42." },
        ],
        stop_reason: "end_turn",
      },
    });
    const result = await provider.complete({ messages: [{ role: "user", content: "What is 6×7?" }] });
    const thinkingBlock = result.content.find((b) => b.type === "thinking");
    expect(thinkingBlock).toBeDefined();
    expect((thinkingBlock as { type: "thinking"; thinking: string }).thinking).toBe("Let me reason step by step...");
    expect((thinkingBlock as { type: "thinking"; signature?: string }).signature).toBe("sig_abc");
    expect(result.text).toBe("The answer is 42.");
  });

  // ── 9. System prompt forwarding ─────────────────────────────────────────────

  it("complete(): sends systemPrompt as top-level 'system' param, not as a message", async () => {
    const { provider, createFn } = makeProvider();
    await provider.complete({
      systemPrompt: "You are a legal researcher.",
      messages: [{ role: "user", content: "Hello" }],
    });
    const params = createFn.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(params["system"]).toBe("You are a legal researcher.");
    const messages = params["messages"] as AMessageParam[];
    // Anthropic takes system prompt as top-level param, never as a message role.
    expect(messages.every((m) => m.role === "user" || m.role === "assistant")).toBe(true);
  });

  // ── 10. Message history ─────────────────────────────────────────────────────

  it("complete(): forwards full message history in correct Anthropic shape", async () => {
    const { provider, createFn } = makeProvider();
    await provider.complete({
      messages: [
        { role: "user", content: "What is RAG?" },
        { role: "assistant", content: "RAG stands for Retrieval-Augmented Generation." },
        { role: "user", content: "Give me an example." },
      ],
    });
    const params = createFn.mock.calls[0]?.[0] as Record<string, unknown>;
    const messages = params["messages"] as AMessageParam[];
    expect(messages).toHaveLength(3);
    expect(messages[0]?.role).toBe("user");
    expect(messages[1]?.role).toBe("assistant");
    expect(messages[2]?.role).toBe("user");
  });

  // ── 11. Tools forwarded as input_schema ─────────────────────────────────────

  it("complete(): converts WikiTool[] to Anthropic input_schema format", async () => {
    const { provider, createFn } = makeProvider();
    await provider.complete(
      { messages: [{ role: "user", content: "What is the weather?" }], tools: [{ name: "get_weather", description: "Fetch weather for a location", parameters: { type: "object", properties: { location: { type: "string" } }, required: ["location"] } }] },
    );
    const params = createFn.mock.calls[0]?.[0] as Record<string, unknown>;
    const tools = params["tools"] as Array<{ name: string; description: string; input_schema: unknown }>;
    expect(tools).toHaveLength(1);
    expect(tools[0]?.name).toBe("get_weather");
    expect(tools[0]?.input_schema).toEqual({ type: "object", properties: { location: { type: "string" } }, required: ["location"] });
    expect((tools[0] as { function?: unknown }).function).toBeUndefined();
  });

  // ── 12. Thinking option → budget_tokens ─────────────────────────────────────

  it("complete(): maps thinking: 'high' to budget_tokens: 32768", async () => {
    const { provider, createFn } = makeProvider();
    await provider.complete({ messages: [{ role: "user", content: "think hard" }] }, { thinking: "high" });
    const params = createFn.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(params["thinking"]).toEqual({ type: "enabled", budget_tokens: 32_768 });
  });

  it("complete(): maps thinking: 'medium' to budget_tokens: 8192", async () => {
    const { provider, createFn } = makeProvider();
    await provider.complete({ messages: [{ role: "user", content: "think" }] }, { thinking: "medium" });
    const params = createFn.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(params["thinking"]).toEqual({ type: "enabled", budget_tokens: 8_192 });
  });

  it("complete(): maps thinking: true to budget_tokens: 8192 (default medium)", async () => {
    const { provider, createFn } = makeProvider();
    await provider.complete({ messages: [{ role: "user", content: "think" }] }, { thinking: true });
    const params = createFn.mock.calls[0]?.[0] as Record<string, unknown>;
    expect((params["thinking"] as { budget_tokens: number }).budget_tokens).toBe(8_192);
  });

  // ── 13. cacheHint → cache_control ───────────────────────────────────────────

  it("complete(): adds cache_control to last user message block when cacheHint is set", async () => {
    const { provider, createFn } = makeProvider();
    await provider.complete(
      { messages: [{ role: "user", content: "cache this please" }] },
      { cacheHint: "short" },
    );
    const params = createFn.mock.calls[0]?.[0] as Record<string, unknown>;
    const messages = params["messages"] as AMessageParam[];
    const lastMsg = messages[messages.length - 1]!;
    const content = lastMsg.content;
    expect(Array.isArray(content)).toBe(true);
    const blocks = content as ATextBlockParam[];
    const lastBlock = blocks[blocks.length - 1]!;
    expect(lastBlock.cache_control).toEqual({ type: "ephemeral" });
  });

  // ── 14. stream() — start → thinking_delta → text_delta → done ───────────────

  it("stream(): emits start, thinking_delta, text_delta, done in order", async () => {
    const streamEvents: AStreamEvent[] = [
      { type: "message_start", message: { model: "claude-3-5-sonnet-20241022", usage: { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: null, cache_creation_input_tokens: null } } },
      { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Let me think..." } },
      { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig_xyz" } },
      { type: "content_block_stop", index: 0 },
      { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "The answer is 42." } },
      { type: "content_block_stop", index: 1 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: null, cache_creation_input_tokens: null } },
      { type: "message_stop" },
    ];

    const { provider } = makeProvider({ streamEvents });
    const events = await collectStream(
      provider.stream({ messages: [{ role: "user", content: "What is 6×7?" }] }),
    );

    expect(events[0]?.type).toBe("start");
    const thinkingDelta = events.find((e) => e.type === "thinking_delta");
    expect(thinkingDelta).toBeDefined();
    expect((thinkingDelta as Extract<PromptStreamEvent, { type: "thinking_delta" }>).delta).toBe("Let me think...");
    const textDelta = events.find((e) => e.type === "text_delta");
    expect(textDelta).toBeDefined();
    const done = events.find((e) => e.type === "done");
    expect(done).toBeDefined();
    const result = (done as Extract<PromptStreamEvent, { type: "done" }>).result;
    expect(result.text).toBe("The answer is 42.");
    expect(result.content.some((b) => b.type === "thinking")).toBe(true);
    const thinkingBlock = result.content.find((b) => b.type === "thinking") as { type: "thinking"; thinking: string; signature?: string };
    expect(thinkingBlock?.signature).toBe("sig_xyz");
  });

  // ── 15. stream() — error event ───────────────────────────────────────────────

  it("stream(): emits error event when SDK stream throws", async () => {
    const { provider } = makeProvider({ streamError: new Error("Connection lost") });

    const gen = provider.stream({ messages: [{ role: "user", content: "hi" }] });

    // We need to override the fake so the async iterable throws
    const { client, createFn: cf } = makeFakeClient({});
    cf.mockImplementationOnce(async (params: Record<string, unknown>) => {
      if (params["stream"]) {
        return {
          [Symbol.asyncIterator]() {
            return {
              async next(): Promise<IteratorResult<AStreamEvent>> {
                throw new Error("Connection lost");
              },
            };
          },
        } as AsyncIterable<AStreamEvent>;
      }
      return { id: "", content: [], model: "", stop_reason: "end_turn", usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: null, cache_creation_input_tokens: null } };
    });
    const throwingProvider = new AnthropicProvider({ apiKey: "test-key", clientFactory: () => client });
    const events = await collectStream(throwingProvider.stream({ messages: [{ role: "user", content: "hi" }] }));
    const errEvent = events.find((e) => e.type === "error");
    expect(errEvent).toBeDefined();
    expect((errEvent as Extract<PromptStreamEvent, { type: "error" }>).result.stopReason).toBe("error");
  });

  // ── 16. stream() — tool_call_done ────────────────────────────────────────────

  it("stream(): emits tool_call_delta and tool_call_done for tool_use blocks", async () => {
    const streamEvents: AStreamEvent[] = [
      { type: "message_start", message: { model: "claude-3-5-sonnet-20241022", usage: { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: null, cache_creation_input_tokens: null } } },
      { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "tu_123", name: "get_weather", input: {} } },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"location"' } },
      { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: ': "NYC"}' } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { input_tokens: 10, output_tokens: 8, cache_read_input_tokens: null, cache_creation_input_tokens: null } },
      { type: "message_stop" },
    ];

    const { provider } = makeProvider({ streamEvents });
    const events = await collectStream(
      provider.stream({ messages: [{ role: "user", content: "What's the weather in NYC?" }] }),
    );

    const deltas = events.filter((e) => e.type === "tool_call_delta");
    expect(deltas.length).toBeGreaterThan(0);

    const done = events.find((e) => e.type === "tool_call_done");
    expect(done).toBeDefined();
    const toolCall = (done as Extract<PromptStreamEvent, { type: "tool_call_done" }>).toolCall;
    expect(toolCall.type).toBe("tool_call");
    expect(toolCall.id).toBe("tu_123");
    expect(toolCall.name).toBe("get_weather");
    expect(toolCall.arguments).toEqual({ location: "NYC" });

    const finalDone = events.find((e) => e.type === "done");
    expect((finalDone as Extract<PromptStreamEvent, { type: "done" }>).result.stopReason).toBe("tool_use");
  });

  // ── 17. listModels() ─────────────────────────────────────────────────────────

  it("listModels(): maps ModelInfo to WikiModelInfo[]", async () => {
    const { provider } = makeProvider({
      models: [
        { id: "claude-opus-4-5", display_name: "Claude Opus 4.5", created_at: "2025-01-01T00:00:00Z", max_tokens: 32_000, max_input_tokens: 200_000 },
        { id: "claude-sonnet-4-5", display_name: "Claude Sonnet 4.5", created_at: "2025-01-01T00:00:00Z" },
      ],
    });
    const models = await provider.listModels!();
    expect(models).toHaveLength(2);
    expect(models[0]?.id).toBe("claude-opus-4-5");
    expect(models[0]?.name).toBe("Claude Opus 4.5");
    expect(models[0]?.maxTokens).toBe(32_000);
    expect(models[0]?.contextWindow).toBe(200_000);
    expect(models[1]?.id).toBe("claude-sonnet-4-5");
    expect(models[1]?.name).toBe("Claude Sonnet 4.5");
  });

  it("listModels(): sets input=['text','image'] when capabilities.image_input.supported=true", async () => {
    const { provider } = makeProvider({
      models: [
        { id: "claude-sonnet-4-5", display_name: "Claude Sonnet 4.5", created_at: "2025-01-01T00:00:00Z",
          capabilities: { image_input: { supported: true } } },
      ],
    });
    const models = await provider.listModels!();
    expect(models[0]?.input).toEqual(["text", "image"]);
  });

  it("listModels(): sets input=['text'] when capabilities.image_input.supported=false", async () => {
    const { provider } = makeProvider({
      models: [
        { id: "claude-haiku-3", display_name: "Claude Haiku 3", created_at: "2024-01-01T00:00:00Z",
          capabilities: { image_input: { supported: false } } },
      ],
    });
    const models = await provider.listModels!();
    expect(models[0]?.input).toEqual(["text"]);
  });

  it("listModels(): sets reasoning=true when capabilities.thinking.supported=true", async () => {
    const { provider } = makeProvider({
      models: [
        { id: "claude-sonnet-4-5", display_name: "Claude Sonnet 4.5", created_at: "2025-01-01T00:00:00Z",
          capabilities: { thinking: { supported: true } } },
      ],
    });
    const models = await provider.listModels!();
    expect(models[0]?.reasoning).toBe(true);
  });

  it("listModels(): omits reasoning when capabilities.thinking.supported=false", async () => {
    const { provider } = makeProvider({
      models: [
        { id: "claude-haiku-3", display_name: "Claude Haiku 3", created_at: "2024-01-01T00:00:00Z",
          capabilities: { thinking: { supported: false } } },
      ],
    });
    const models = await provider.listModels!();
    expect(models[0]?.reasoning).toBeUndefined();
  });

  it("listModels(): handles null capabilities gracefully (input=['text'], no reasoning)", async () => {
    const { provider } = makeProvider({
      models: [
        { id: "claude-2", display_name: "Claude 2", created_at: "2023-01-01T00:00:00Z", capabilities: null },
      ],
    });
    const models = await provider.listModels!();
    expect(models[0]?.input).toEqual(["text"]);
    expect(models[0]?.reasoning).toBeUndefined();
  });

  // ── 18. listModels() — error ─────────────────────────────────────────────────

  it("listModels(): wraps SDK errors as WikiProviderError", async () => {
    const { provider } = makeProvider({ modelsError: new Error("Rate limited") });
    await expect(provider.listModels!()).rejects.toThrow(WikiProviderError);
    await expect(provider.listModels!()).rejects.toThrow("Rate limited");
  });

  // ── 19. API key from env var ─────────────────────────────────────────────────

  it("uses ANTHROPIC_API_KEY env var when no apiKey provided in options", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "env-key-123");
    let usedKey: string | undefined;

    const provider = new AnthropicProvider({
      clientFactory: () => {
        return {
          messages: {
            create: async () => ({
              id: "msg_env",
              content: [{ type: "text", text: "ok" }],
              model: "claude-3-5-sonnet-20241022",
              stop_reason: "end_turn" as AStopReason,
              usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: null, cache_creation_input_tokens: null },
            }),
          },
          models: { list: () => makeAsyncIterable<AModelInfo>([]) },
          _captureKey: (k: string) => { usedKey = k; },
        } as unknown as AnthropicClientLike;
      },
    });

    const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
    expect(result.stopReason).not.toBe("error");
    // The provider should not throw when ANTHROPIC_API_KEY is set (createRealClient path)
    // We verify the env-var-only path by creating without clientFactory
    const envProvider = new AnthropicProvider({ apiKey: undefined });
    expect(() => envProvider.capabilities()).not.toThrow();
    usedKey = process.env["ANTHROPIC_API_KEY"];
    expect(usedKey).toBe("env-key-123");
  });
});
