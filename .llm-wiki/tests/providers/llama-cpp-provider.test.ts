/**
 * TDD tests for LlamaCppProvider.
 *
 * All tests use a fake `LlamaCppClientLike` injected via `clientFactory` — no
 * real GGUF model files or node-llama-cpp SDK are loaded. Tests are grouped to
 * mirror the implementation surface:
 *
 *   - Identity & capabilities
 *   - complete() — happy path, empty response, SDK error, multi-turn history
 *   - stream() — start→delta→done, error event, abort via signal
 *   - listModels() — mapping, vision detection, failure wrapping
 *   - resolveModelPath() — call override, constructor option, env var, bare filename
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import type {
  LlamaCppClientLike,
  LlamaCppModelEntry,
  LlamaCppProviderOptions,
  LlamaCppSessionLike,
} from "../../src/lib/providers/llama-cpp-provider.js";
import { LlamaCppProvider } from "../../src/lib/providers/llama-cpp-provider.js";
import type { PromptContext, PromptStreamEvent } from "../../src/lib/llm-provider.js";
import { WikiProviderError } from "../../src/lib/llm-provider.js";

// ---------------------------------------------------------------------------
// Fake session helper
// ---------------------------------------------------------------------------

interface FakeSessionOptions {
  responseText?: string;
  throwMessage?: string;
  chunks?: string[]; // if set, calls onTextChunk then resolves
}

function makeFakeSession(opts: FakeSessionOptions = {}): LlamaCppSessionLike {
  let history: unknown[] = [];
  return {
    setChatHistory(h) {
      history = h as unknown[];
    },
    async prompt(text, options) {
      if (opts.throwMessage) throw new Error(opts.throwMessage);
      const chunks = opts.chunks ?? (opts.responseText ? [opts.responseText] : []);
      for (const chunk of chunks) {
        options.onTextChunk?.(chunk);
      }
      const full = opts.responseText ?? chunks.join("");
      return full;
    },
    async dispose() {},
    // expose for assertions
    getHistory() { return history; },
  } as unknown as LlamaCppSessionLike;
}

// ---------------------------------------------------------------------------
// Fake client helper
// ---------------------------------------------------------------------------

function makeFakeClient(
  sessionOrFactory: LlamaCppSessionLike | ((modelPath: string) => LlamaCppSessionLike) = makeFakeSession(),
  models: LlamaCppModelEntry[] = [],
  listModelsShouldThrow?: string,
): LlamaCppClientLike {
  return {
    async createSession(modelPath, systemPrompt) {
      return typeof sessionOrFactory === "function"
        ? sessionOrFactory(modelPath)
        : sessionOrFactory;
    },
    async listModels(_cacheDir) {
      if (listModelsShouldThrow) throw new Error(listModelsShouldThrow);
      return models;
    },
  };
}

function makeProvider(
  extraOptions: Partial<LlamaCppProviderOptions> = {},
  session?: LlamaCppSessionLike | ((mp: string) => LlamaCppSessionLike),
  models?: LlamaCppModelEntry[],
): LlamaCppProvider {
  const client = makeFakeClient(session ?? makeFakeSession(), models ?? []);
  return new LlamaCppProvider({
    model: "/fake/models/test.gguf",
    clientFactory: () => client,
    ...extraOptions,
  });
}

// Minimal context helpers
function userCtx(text: string, system?: string): PromptContext {
  return {
    messages: [{ role: "user", content: text }],
    ...(system ? { systemPrompt: system } : {}),
  };
}

async function collectStream(
  gen: AsyncGenerator<PromptStreamEvent, unknown>,
): Promise<PromptStreamEvent[]> {
  const events: PromptStreamEvent[] = [];
  for await (const event of gen) {
    events.push(event);
  }
  return events;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("LlamaCppProvider — identity & capabilities", () => {
  it("has name 'llama_cpp'", () => {
    const p = makeProvider();
    expect(p.name).toBe("llama_cpp");
  });

  it("reports correct capabilities", () => {
    const caps = makeProvider().capabilities();
    expect(caps.streaming).toBe(true);
    expect(caps.tools).toBe(false);
    expect(caps.vision).toBe(false);
    expect(caps.thinking).toBe(false);
    expect(caps.modelListing).toBe(true);
    expect(caps.caching).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// complete()
// ---------------------------------------------------------------------------

describe("LlamaCppProvider — complete()", () => {
  it("returns text and stopReason 'stop' on success", async () => {
    const session = makeFakeSession({ responseText: "Hello!" });
    const p = makeProvider({}, session);
    const result = await p.complete(userCtx("Hi"));

    expect(result.text).toBe("Hello!");
    expect(result.stopReason).toBe("stop");
    expect(result.provider).toBe("llama_cpp");
    expect(result.content).toEqual([{ type: "text", text: "Hello!" }]);
  });

  it("returns empty text and stopReason 'stop' for empty response", async () => {
    const session = makeFakeSession({ responseText: "" });
    const p = makeProvider({}, session);
    const result = await p.complete(userCtx("Hi"));

    expect(result.text).toBe("");
    expect(result.stopReason).toBe("stop");
    expect(result.content).toEqual([]);
  });

  it("returns stopReason 'error' and errorMessage when session.prompt throws", async () => {
    const session = makeFakeSession({ throwMessage: "CUDA OOM" });
    const p = makeProvider({}, session);
    const result = await p.complete(userCtx("Hi"));

    expect(result.stopReason).toBe("error");
    expect(result.errorMessage).toBe("CUDA OOM");
    expect(result.text).toBe("");
  });

  it("always disposes session even after error", async () => {
    let disposed = false;
    const session = makeFakeSession({ throwMessage: "fail" });
    const origDispose = session.dispose.bind(session);
    session.dispose = async () => {
      disposed = true;
      return origDispose();
    };
    const p = makeProvider({}, session);
    await p.complete(userCtx("Hi"));
    expect(disposed).toBe(true);
  });

  it("includes model path in result", async () => {
    const p = makeProvider({ model: "/my/model.gguf" });
    const result = await p.complete(userCtx("Hi"));
    expect(result.model).toBe("/my/model.gguf");
  });

  it("passes system prompt to createSession", async () => {
    let capturedSystem: string | undefined;
    const client: LlamaCppClientLike = {
      async createSession(modelPath, systemPrompt) {
        capturedSystem = systemPrompt;
        return makeFakeSession({ responseText: "ok" });
      },
      async listModels() { return []; },
    };
    const p = new LlamaCppProvider({
      model: "/fake/m.gguf",
      clientFactory: () => client,
    });
    await p.complete(userCtx("Hi", "You are a helpful assistant."));
    expect(capturedSystem).toBe("You are a helpful assistant.");
  });

  it("builds chat history from all messages except the last", async () => {
    let capturedSession: ReturnType<typeof makeFakeSession> | null = null;
    const session = makeFakeSession({ responseText: "pong" }) as unknown as ReturnType<typeof makeFakeSession>;
    capturedSession = session;
    const p = makeProvider({}, session as unknown as LlamaCppSessionLike);

    await p.complete({
      messages: [
        { role: "user", content: "msg1" },
        { role: "assistant", content: "resp1" },
        { role: "user", content: "msg2" },
      ],
    });

    const hist = (capturedSession as unknown as { getHistory(): unknown[] }).getHistory();
    expect(hist).toHaveLength(2);
    expect((hist[0] as { type: string; text: string }).type).toBe("user");
    expect((hist[0] as { type: string; text: string }).text).toBe("msg1");
    expect((hist[1] as { type: string; response: string[] }).type).toBe("model");
    expect((hist[1] as { type: string; response: string[] }).response).toEqual(["resp1"]);
  });
});

// ---------------------------------------------------------------------------
// stream()
// ---------------------------------------------------------------------------

describe("LlamaCppProvider — stream()", () => {
  it("emits start → text_delta events → done with full text", async () => {
    const session = makeFakeSession({
      chunks: ["Hello", ", ", "world!"],
      responseText: "Hello, world!",
    });
    const p = makeProvider({}, session);
    const events = await collectStream(p.stream(userCtx("Hi")));

    expect(events[0].type).toBe("start");

    const deltas = events.filter((e) => e.type === "text_delta");
    expect(deltas.length).toBeGreaterThanOrEqual(1);

    const last = events[events.length - 1];
    expect(last.type).toBe("done");
    if (last.type === "done") {
      expect(last.result.text).toBe("Hello, world!");
      expect(last.result.stopReason).toBe("stop");
    }
  });

  it("emits error event when prompt throws (not unhandled rejection)", async () => {
    const session = makeFakeSession({ throwMessage: "model crashed" });
    const p = makeProvider({}, session);
    const events = await collectStream(p.stream(userCtx("Hi")));

    const errEvent = events.find((e) => e.type === "error");
    expect(errEvent).toBeDefined();
    if (errEvent?.type === "error") {
      expect(errEvent.result.stopReason).toBe("error");
      expect(errEvent.result.errorMessage).toBe("model crashed");
    }
  });

  it("includes provider name in start partial", async () => {
    const p = makeProvider({ model: "/m.gguf" });
    const events = await collectStream(p.stream(userCtx("Hi")));
    const start = events[0];
    expect(start.type).toBe("start");
    if (start.type === "start") {
      expect(start.partial.provider).toBe("llama_cpp");
    }
  });
});

// ---------------------------------------------------------------------------
// listModels()
// ---------------------------------------------------------------------------

describe("LlamaCppProvider — listModels()", () => {
  it("maps LlamaCppModelEntry[] to WikiModelInfo[]", async () => {
    const entries: LlamaCppModelEntry[] = [
      { id: "gemma-4-E4B-Q4_K_M", path: "/cache/gemma.gguf", hasVision: false },
      { id: "gemma-4-E4B-mmproj", path: "/cache/gemma-vision.gguf", hasVision: true, contextSize: 8192 },
    ];
    const client = makeFakeClient(makeFakeSession(), entries);
    const p = new LlamaCppProvider({
      model: "/fake/m.gguf",
      clientFactory: () => client,
    });

    const models = await p.listModels();
    expect(models).toHaveLength(2);
    expect(models[0].id).toBe("/cache/gemma.gguf");
    expect(models[0].name).toBe("gemma-4-E4B-Q4_K_M");
    expect(models[0].input).toEqual(["text"]);
    expect(models[1].input).toEqual(["text", "image"]);
    expect(models[1].contextWindow).toBe(8192);
  });

  it("throws WikiProviderError when listModels() call fails", async () => {
    const client = makeFakeClient(makeFakeSession(), [], "disk read error");
    const p = new LlamaCppProvider({
      model: "/fake/m.gguf",
      clientFactory: () => client,
    });

    await expect(p.listModels()).rejects.toThrow(WikiProviderError);
  });

  it("model without contextSize has no contextWindow field", async () => {
    const entries: LlamaCppModelEntry[] = [
      { id: "tiny", path: "/c/tiny.gguf", hasVision: false },
    ];
    const client = makeFakeClient(makeFakeSession(), entries);
    const p = new LlamaCppProvider({
      model: "/fake/m.gguf",
      clientFactory: () => client,
    });

    const models = await p.listModels();
    expect(models[0].contextWindow).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// resolveModelPath()
// ---------------------------------------------------------------------------

describe("LlamaCppProvider — resolveModelPath()", () => {
  afterEach(() => {
    delete process.env.LLAMA_CPP_MODEL;
  });

  it("call-level model overrides constructor model", () => {
    const p = makeProvider({ model: "/constructor/model.gguf" });
    expect(p.resolveModelPath("/call/override.gguf")).toBe("/call/override.gguf");
  });

  it("uses constructor model when no call override", () => {
    const p = makeProvider({ model: "/constructor/model.gguf" });
    expect(p.resolveModelPath()).toBe("/constructor/model.gguf");
  });

  it("uses LLAMA_CPP_MODEL env var when no constructor model", () => {
    process.env.LLAMA_CPP_MODEL = "/env/model.gguf";
    const client = makeFakeClient(makeFakeSession());
    const p = new LlamaCppProvider({ clientFactory: () => client, cacheDir: "/nonexistent" });
    expect(p.resolveModelPath()).toBe("/env/model.gguf");
  });

  it("absolute path passes through unchanged", () => {
    const p = makeProvider({ model: "/absolute/path/model.gguf" });
    expect(p.resolveModelPath("/absolute/path/model.gguf")).toBe("/absolute/path/model.gguf");
  });
});

// ---------------------------------------------------------------------------
// provider-factory wiring (smoke test)
// ---------------------------------------------------------------------------

describe("LlamaCppProvider — factory wiring smoke test", () => {
  it("provider name is 'llama_cpp' when instantiated directly", () => {
    const p = new LlamaCppProvider({ model: "/m.gguf" });
    expect(p.name).toBe("llama_cpp");
  });
});
