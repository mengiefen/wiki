import { describe, expect, it } from "vitest";
import type {
  GeminiClientLike,
  GeminiGenerateContentResponse,
  GeminiModelInfo,
  GeminiProviderOptions,
} from "../../src/lib/providers/gemini-provider.js";
import { GeminiProvider } from "../../src/lib/providers/gemini-provider.js";
import { WikiProviderError } from "../../src/lib/llm-provider.js";
import type { PromptStreamEvent, WikiToolCall } from "../../src/lib/llm-provider.js";

// ---------------------------------------------------------------------------
// Fake client builder
// ---------------------------------------------------------------------------

function makeFakeClient(overrides: {
  generateResponse?: GeminiGenerateContentResponse;
  generateError?: Error;
  streamChunks?: GeminiGenerateContentResponse[];
  streamError?: Error;
  listModels?: GeminiModelInfo[];
  listModelsError?: Error;
} = {}): GeminiClientLike {
  const defaultResponse: GeminiGenerateContentResponse = {
    text: "hello world",
    candidates: [
      {
        content: { role: "model", parts: [{ text: "hello world" }] },
        finishReason: "STOP",
      },
    ],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
  };

  const client: GeminiClientLike = {
    models: {
      async generateContent(_params) {
        if (overrides.generateError) throw overrides.generateError;
        return overrides.generateResponse ?? defaultResponse;
      },
      async generateContentStream(_params) {
        if (overrides.streamError) throw overrides.streamError;
        const chunks = overrides.streamChunks ?? [
          {
            candidates: [{ content: { role: "model", parts: [{ text: "hi" }] } }],
          },
          {
            candidates: [
              { content: { role: "model", parts: [{ text: " there" }] }, finishReason: "STOP" },
            ],
            usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3, totalTokenCount: 8 },
          },
        ];
        return (async function* () {
          for (const c of chunks) yield c;
        })();
      },
      async list(_params) {
        if (overrides.listModelsError) throw overrides.listModelsError;
        const models = overrides.listModels ?? [
          {
            name: "models/gemini-2.5-flash",
            displayName: "Gemini 2.5 Flash",
            inputTokenLimit: 1_000_000,
            outputTokenLimit: 8_192,
            supportedGenerationMethods: ["generateContent", "countTokens"],
          },
        ];
        return (async function* () {
          for (const m of models) yield m;
        })();
      },
    },
  };

  return client;
}

function makeProvider(
  overrides: Parameters<typeof makeFakeClient>[0] = {},
  opts: Partial<GeminiProviderOptions> = {},
): GeminiProvider {
  const client = makeFakeClient(overrides);
  return new GeminiProvider({
    apiKey: "test-key",
    clientFactory: () => client,
    ...opts,
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("GeminiProvider", () => {
  describe("identity", () => {
    it("has name 'gemini'", () => {
      const provider = makeProvider();
      expect(provider.name).toBe("gemini");
    });
  });

  describe("capabilities()", () => {
    it("returns correct capability flags", () => {
      const provider = makeProvider();
      expect(provider.capabilities()).toMatchObject({
        streaming: true,
        tools: true,
        thinking: true,
        vision: true,
        modelListing: true,
        caching: false,
      });
    });
  });

  describe("complete()", () => {
    it("returns text from the response", async () => {
      const provider = makeProvider({
        generateResponse: {
          candidates: [
            { content: { role: "model", parts: [{ text: "answer text" }] }, finishReason: "STOP" },
          ],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, totalTokenCount: 14 },
        },
      });
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.text).toBe("answer text");
      expect(result.stopReason).toBe("stop");
      expect(result.provider).toBe("gemini");
    });

    it("includes usage metadata", async () => {
      const provider = makeProvider({
        generateResponse: {
          candidates: [
            { content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" },
          ],
          usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10, totalTokenCount: 30 },
        },
      });
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.usage).toEqual({ input: 20, output: 10, totalTokens: 30 });
    });

    it("returns error result when API throws", async () => {
      const provider = makeProvider({ generateError: new Error("API unavailable") });
      const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(result.stopReason).toBe("error");
      expect(result.errorMessage).toContain("API unavailable");
    });

    it("uses options.model when provided", async () => {
      const provider = makeProvider({
        generateResponse: {
          candidates: [
            {
              content: { role: "model", parts: [{ text: "ok" }] },
              finishReason: "STOP",
            },
          ],
          modelVersion: "gemini-2.5-pro",
        },
      });
      const result = await provider.complete(
        { messages: [{ role: "user", content: "hi" }] },
        { model: "gemini-2.5-pro" },
      );
      expect(result.model).toBe("gemini-2.5-pro");
    });

    it("defaults to gemini-2.5-flash when no model specified", async () => {
      const client = makeFakeClient();
      let capturedModel = "";
      const spy: GeminiClientLike = {
        models: {
          ...client.models,
          async generateContent(params) {
            capturedModel = params.model;
            return client.models.generateContent(params);
          },
        },
      };
      const provider = new GeminiProvider({ apiKey: "k", clientFactory: () => spy });
      await provider.complete({ messages: [{ role: "user", content: "hi" }] });
      expect(capturedModel).toBe("gemini-2.5-flash");
    });

    it("maps MAX_TOKENS finishReason to 'length' stopReason", async () => {
      const provider = makeProvider({
        generateResponse: {
          candidates: [
            { content: { role: "model", parts: [{ text: "cut off" }] }, finishReason: "MAX_TOKENS" },
          ],
        },
      });
      const result = await provider.complete({ messages: [{ role: "user", content: "write long" }] });
      expect(result.stopReason).toBe("length");
    });

    it("passes system prompt as systemInstruction", async () => {
      const client = makeFakeClient();
      let capturedSystemInstruction: string | undefined;
      const spy: GeminiClientLike = {
        models: {
          ...client.models,
          async generateContent(params) {
            capturedSystemInstruction = params.config?.systemInstruction;
            return client.models.generateContent(params);
          },
        },
      };
      const provider = new GeminiProvider({ apiKey: "k", clientFactory: () => spy });
      await provider.complete({
        systemPrompt: "You are a helpful assistant.",
        messages: [{ role: "user", content: "hi" }],
      });
      expect(capturedSystemInstruction).toBe("You are a helpful assistant.");
    });

    it("maps thinking parts to PromptThinkingBlock in content", async () => {
      const provider = makeProvider({
        generateResponse: {
          candidates: [
            {
              content: {
                role: "model",
                parts: [
                  { text: "let me think", thought: true, thoughtSignature: "sig123" },
                  { text: "the answer is 42" },
                ],
              },
              finishReason: "STOP",
            },
          ],
        },
      });
      const result = await provider.complete({ messages: [{ role: "user", content: "42?" }] });
      expect(result.text).toBe("the answer is 42");
      const thinkingBlock = result.content.find((b) => b.type === "thinking");
      expect(thinkingBlock).toBeDefined();
      expect((thinkingBlock as { type: "thinking"; thinking: string; signature?: string }).thinking).toBe(
        "let me think",
      );
      expect(
        (thinkingBlock as { type: "thinking"; thinking: string; signature?: string }).signature,
      ).toBe("sig123");
    });

    it("maps functionCall parts to WikiToolCall in content", async () => {
      const provider = makeProvider({
        generateResponse: {
          candidates: [
            {
              content: {
                role: "model",
                parts: [
                  {
                    functionCall: {
                      id: "call-1",
                      name: "search",
                      args: { query: "gemini docs" },
                    },
                  },
                ],
              },
              finishReason: "STOP",
            },
          ],
        },
      });
      const result = await provider.complete({ messages: [{ role: "user", content: "search" }] });
      const toolCall = result.content.find((b) => b.type === "tool_call") as WikiToolCall | undefined;
      expect(toolCall).toBeDefined();
      expect(toolCall?.name).toBe("search");
      expect(toolCall?.arguments).toEqual({ query: "gemini docs" });
      expect(toolCall?.id).toBe("call-1");
    });

    it("passes tools as functionDeclarations", async () => {
      const client = makeFakeClient();
      let capturedTools: unknown;
      const spy: GeminiClientLike = {
        models: {
          ...client.models,
          async generateContent(params) {
            capturedTools = params.config?.tools;
            return client.models.generateContent(params);
          },
        },
      };
      const provider = new GeminiProvider({ apiKey: "k", clientFactory: () => spy });
      await provider.complete({
        messages: [{ role: "user", content: "hi" }],
        tools: [
          {
            name: "myTool",
            description: "does stuff",
            parameters: { type: "object", properties: {} },
          },
        ],
      });
      expect(capturedTools).toEqual([
        {
          functionDeclarations: [
            {
              name: "myTool",
              description: "does stuff",
              parameters: { type: "object", properties: {} },
            },
          ],
        },
      ]);
    });

    it("passes thinkingConfig when options.thinking is true", async () => {
      const client = makeFakeClient();
      let capturedThinking: unknown;
      const spy: GeminiClientLike = {
        models: {
          ...client.models,
          async generateContent(params) {
            capturedThinking = params.config?.thinkingConfig;
            return client.models.generateContent(params);
          },
        },
      };
      const provider = new GeminiProvider({ apiKey: "k", clientFactory: () => spy });
      await provider.complete(
        { messages: [{ role: "user", content: "think" }] },
        { thinking: true },
      );
      expect(capturedThinking).toEqual({ includeThoughts: true, thinkingBudget: -1 });
    });

    it("passes thinkingConfig with budget for 'high' level", async () => {
      const client = makeFakeClient();
      let capturedThinking: unknown;
      const spy: GeminiClientLike = {
        models: {
          ...client.models,
          async generateContent(params) {
            capturedThinking = params.config?.thinkingConfig;
            return client.models.generateContent(params);
          },
        },
      };
      const provider = new GeminiProvider({ apiKey: "k", clientFactory: () => spy });
      await provider.complete(
        { messages: [{ role: "user", content: "think hard" }] },
        { thinking: "high" },
      );
      expect(capturedThinking).toEqual({ includeThoughts: true, thinkingBudget: 24576 });
    });

    it("builds multi-turn conversation history correctly", async () => {
      const client = makeFakeClient();
      let capturedContents: unknown;
      const spy: GeminiClientLike = {
        models: {
          ...client.models,
          async generateContent(params) {
            capturedContents = params.contents;
            return client.models.generateContent(params);
          },
        },
      };
      const provider = new GeminiProvider({ apiKey: "k", clientFactory: () => spy });
      await provider.complete({
        messages: [
          { role: "user", content: "hello" },
          { role: "assistant", content: "hi there" },
          { role: "user", content: "how are you?" },
        ],
      });
      expect(capturedContents).toEqual([
        { role: "user", parts: [{ text: "hello" }] },
        { role: "model", parts: [{ text: "hi there" }] },
        { role: "user", parts: [{ text: "how are you?" }] },
      ]);
    });

    it("converts image blocks to inlineData parts", async () => {
      const client = makeFakeClient();
      let capturedContents: unknown;
      const spy: GeminiClientLike = {
        models: {
          ...client.models,
          async generateContent(params) {
            capturedContents = params.contents;
            return client.models.generateContent(params);
          },
        },
      };
      const provider = new GeminiProvider({ apiKey: "k", clientFactory: () => spy });
      await provider.complete({
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "describe this" },
              { type: "image", data: "base64data", mimeType: "image/jpeg" },
            ],
          },
        ],
      });
      const firstContent = (capturedContents as { role: string; parts: unknown[] }[])[0];
      expect(firstContent.parts).toEqual([
        { text: "describe this" },
        { inlineData: { data: "base64data", mimeType: "image/jpeg" } },
      ]);
    });

    it("handles tool result blocks with function name lookup", async () => {
      const client = makeFakeClient();
      let capturedContents: unknown;
      const spy: GeminiClientLike = {
        models: {
          ...client.models,
          async generateContent(params) {
            capturedContents = params.contents;
            return client.models.generateContent(params);
          },
        },
      };
      const provider = new GeminiProvider({ apiKey: "k", clientFactory: () => spy });
      await provider.complete({
        messages: [
          { role: "user", content: "search for X" },
          {
            role: "assistant",
            content: [{ type: "tool_call", id: "tc-1", name: "search", arguments: { q: "X" } }],
          },
          {
            role: "user",
            content: [{ type: "tool_result", toolCallId: "tc-1", content: "found results" }],
          },
        ],
      });
      const contents = capturedContents as { role: string; parts: { functionResponse?: unknown }[] }[];
      expect(contents[2].role).toBe("user");
      expect(contents[2].parts[0].functionResponse).toMatchObject({
        id: "tc-1",
        name: "search",
        response: { output: "found results" },
      });
    });
  });

  describe("stream()", () => {
    it("emits start → text_delta events → done", async () => {
      const provider = makeProvider({
        streamChunks: [
          { candidates: [{ content: { role: "model", parts: [{ text: "hello" }] } }] },
          {
            candidates: [
              { content: { role: "model", parts: [{ text: " world" }] }, finishReason: "STOP" },
            ],
          },
        ],
      });

      const events: PromptStreamEvent[] = [];
      const gen = provider.stream({ messages: [{ role: "user", content: "hi" }] });
      for await (const ev of gen) {
        events.push(ev);
      }

      expect(events[0].type).toBe("start");
      const textDeltas = events.filter((e) => e.type === "text_delta");
      expect(textDeltas.length).toBeGreaterThanOrEqual(1);
      expect(events.at(-1)?.type).toBe("done");
      const doneEvent = events.at(-1) as Extract<PromptStreamEvent, { type: "done" }>;
      expect(doneEvent.result.text).toBe("hello world");
    });

    it("done result has correct provider and stopReason", async () => {
      const provider = makeProvider();
      const gen = provider.stream({ messages: [{ role: "user", content: "ping" }] });
      let doneResult: PromptResult | undefined;
      for await (const ev of gen) {
        if (ev.type === "done") doneResult = ev.result;
      }
      expect(doneResult?.provider).toBe("gemini");
      expect(doneResult?.stopReason).toBe("stop");
    });

    it("emits thinking_delta for thought parts", async () => {
      const provider = makeProvider({
        streamChunks: [
          {
            candidates: [
              {
                content: {
                  role: "model",
                  parts: [{ text: "I am thinking...", thought: true }],
                },
              },
            ],
          },
          {
            candidates: [
              {
                content: { role: "model", parts: [{ text: "the answer" }] },
                finishReason: "STOP",
              },
            ],
          },
        ],
      });

      const events: PromptStreamEvent[] = [];
      const gen = provider.stream({ messages: [{ role: "user", content: "think" }] });
      for await (const ev of gen) events.push(ev);

      const thinkingDeltas = events.filter((e) => e.type === "thinking_delta");
      expect(thinkingDeltas.length).toBeGreaterThan(0);
      const doneEvent = events.at(-1) as Extract<PromptStreamEvent, { type: "done" }>;
      const thinkingBlock = doneEvent.result.content.find((b) => b.type === "thinking");
      expect(thinkingBlock).toBeDefined();
    });

    it("emits tool_call_done for functionCall parts", async () => {
      const provider = makeProvider({
        streamChunks: [
          {
            candidates: [
              {
                content: {
                  role: "model",
                  parts: [
                    {
                      functionCall: {
                        id: "fc-1",
                        name: "lookup",
                        args: { key: "value" },
                      },
                    },
                  ],
                },
                finishReason: "STOP",
              },
            ],
          },
        ],
      });

      const events: PromptStreamEvent[] = [];
      const gen = provider.stream({ messages: [{ role: "user", content: "lookup" }] });
      for await (const ev of gen) events.push(ev);

      const toolDoneEvents = events.filter((e) => e.type === "tool_call_done");
      expect(toolDoneEvents.length).toBe(1);
      const tc = (toolDoneEvents[0] as Extract<PromptStreamEvent, { type: "tool_call_done" }>)
        .toolCall;
      expect(tc.name).toBe("lookup");
      expect(tc.arguments).toEqual({ key: "value" });
    });

    it("emits error event when stream throws", async () => {
      const provider = makeProvider({ streamError: new Error("stream broke") });
      const events: PromptStreamEvent[] = [];
      const gen = provider.stream({ messages: [{ role: "user", content: "hi" }] });
      for await (const ev of gen) events.push(ev);

      expect(events.some((e) => e.type === "error")).toBe(true);
    });

    it("returns final PromptResult from generator", async () => {
      const provider = makeProvider();
      const gen = provider.stream({ messages: [{ role: "user", content: "hi" }] });
      let finalResult: PromptResult | undefined;
      let result = await gen.next();
      while (!result.done) {
        result = await gen.next();
      }
      finalResult = result.value;
      expect(finalResult?.provider).toBe("gemini");
      expect(typeof finalResult?.text).toBe("string");
    });
  });

  describe("listModels()", () => {
    it("returns model list with correct fields", async () => {
      const provider = makeProvider({
        listModels: [
          {
            name: "models/gemini-2.5-flash",
            displayName: "Gemini 2.5 Flash",
            inputTokenLimit: 1_000_000,
            outputTokenLimit: 8_192,
            supportedGenerationMethods: ["generateContent", "countTokens"],
          },
          {
            name: "models/gemini-2.5-pro",
            displayName: "Gemini 2.5 Pro",
            inputTokenLimit: 2_000_000,
            outputTokenLimit: 32_768,
            supportedGenerationMethods: ["generateContent"],
          },
        ],
      });
      const models = await provider.listModels!();
      expect(models).toHaveLength(2);
      expect(models[0].id).toBe("gemini-2.5-flash");
      expect(models[0].name).toBe("Gemini 2.5 Flash");
      expect(models[0].contextWindow).toBe(1_000_000);
      expect(models[0].maxTokens).toBe(8_192);
    });

    it("sets reasoning: true for 2.5+ models", async () => {
      const provider = makeProvider({
        listModels: [
          {
            name: "models/gemini-2.5-flash",
            supportedGenerationMethods: ["generateContent"],
          },
          {
            name: "models/gemini-2.0-flash",
            supportedGenerationMethods: ["generateContent"],
          },
        ],
      });
      const models = await provider.listModels!();
      const flash25 = models.find((m) => m.id === "gemini-2.5-flash");
      const flash20 = models.find((m) => m.id === "gemini-2.0-flash");
      expect(flash25?.reasoning).toBe(true);
      expect(flash20?.reasoning).toBeUndefined();
    });

    it("filters out models without generateContent support", async () => {
      const provider = makeProvider({
        listModels: [
          {
            name: "models/gemini-2.5-flash",
            supportedGenerationMethods: ["generateContent"],
          },
          {
            name: "models/text-embedding-004",
            supportedGenerationMethods: ["embedContent"],
          },
        ],
      });
      const models = await provider.listModels!();
      expect(models).toHaveLength(1);
      expect(models[0].id).toBe("gemini-2.5-flash");
    });

    it("sets vision input for non-embedding models", async () => {
      const provider = makeProvider({
        listModels: [
          { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] },
        ],
      });
      const models = await provider.listModels!();
      expect(models[0].input).toEqual(["text", "image"]);
    });

    it("throws WikiProviderError when listing fails", async () => {
      const provider = makeProvider({ listModelsError: new Error("403 forbidden") });
      await expect(provider.listModels!()).rejects.toBeInstanceOf(WikiProviderError);
    });
  });

  describe("createRealClient error handling", () => {
    it("returns error result when no API key configured", async () => {
      const provider = new GeminiProvider({ model: "gemini-2.5-flash" });
      // No clientFactory, no apiKey, no env var → should error gracefully
      const originalEnv = process.env.GEMINI_API_KEY;
      delete process.env.GEMINI_API_KEY;
      try {
        const result = await provider.complete({ messages: [{ role: "user", content: "hi" }] });
        expect(result.stopReason).toBe("error");
        expect(result.errorMessage).toContain("API key");
      } finally {
        if (originalEnv) process.env.GEMINI_API_KEY = originalEnv;
      }
    });
  });
});

// ---------------------------------------------------------------------------
// Type alias for PromptResult (used in stream return type assertions)
// ---------------------------------------------------------------------------

type PromptResult = {
  text: string;
  provider: string;
  model?: string;
  stopReason: string;
  content: { type: string }[];
  timestamp: number;
};
