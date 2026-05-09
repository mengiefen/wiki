import { describe, expect, it } from "vitest";
import {
  WikiProviderError,
  runPrompt,
} from "../src/lib/llm-provider.js";
import type {
  PromptCallOptions,
  PromptContext,
  PromptResult,
  PromptStreamEvent,
  WikiLLMProvider,
  WikiProviderCapabilities,
} from "../src/lib/llm-provider.js";

function makeStubResult(overrides: Partial<PromptResult> = {}): PromptResult {
  return {
    text: "ok",
    content: [{ type: "text", text: "ok" }],
    stopReason: "stop",
    provider: "stub",
    timestamp: Date.now(),
    ...overrides,
  };
}

function makeStubProvider(result: PromptResult): WikiLLMProvider {
  return {
    name: "stub",
    capabilities(): WikiProviderCapabilities {
      return {
        streaming: false,
        tools: false,
        thinking: false,
        vision: false,
        modelListing: false,
        caching: false,
      };
    },
    async complete(): Promise<PromptResult> {
      return result;
    },
    async *stream(): AsyncGenerator<PromptStreamEvent, PromptResult> {
      yield { type: "start", partial: {} };
      yield { type: "done", result };
      return result;
    },
  };
}

describe("WikiProviderError", () => {
  it("extends Error", () => {
    const err = new WikiProviderError("copilot", "session failed");
    expect(err).toBeInstanceOf(Error);
  });

  it("has name WikiProviderError", () => {
    const err = new WikiProviderError("copilot", "session failed");
    expect(err.name).toBe("WikiProviderError");
  });

  it("formats message as [providerName] message", () => {
    const err = new WikiProviderError("openai", "rate limit");
    expect(err.message).toBe("[openai] rate limit");
  });

  it("preserves providerName on the instance", () => {
    const err = new WikiProviderError("ollama", "timeout");
    expect(err.providerName).toBe("ollama");
  });

  it("preserves cause", () => {
    const cause = new Error("original sdk error");
    const err = new WikiProviderError("copilot", "wrapped", cause);
    expect(err.cause).toBe(cause);
  });
});

describe("runPrompt", () => {
  it("resolves to result.text when stopReason is stop", async () => {
    const provider = makeStubProvider(makeStubResult({ text: "hello world" }));
    const result = await runPrompt(provider, "say hi");
    expect(result).toBe("hello world");
  });

  it("resolves to result.text when stopReason is length", async () => {
    const provider = makeStubProvider(makeStubResult({ text: "truncated", stopReason: "length" }));
    expect(await runPrompt(provider, "x")).toBe("truncated");
  });

  it("throws WikiProviderError when stopReason is error", async () => {
    const provider = makeStubProvider(
      makeStubResult({ text: "", stopReason: "error", errorMessage: "quota exceeded" }),
    );
    await expect(runPrompt(provider, "say hi")).rejects.toBeInstanceOf(WikiProviderError);
    await expect(runPrompt(provider, "say hi")).rejects.toThrow("[stub] quota exceeded");
  });

  it("throws WikiProviderError with fallback message when errorMessage is absent", async () => {
    const provider = makeStubProvider(makeStubResult({ text: "", stopReason: "error" }));
    await expect(runPrompt(provider, "x")).rejects.toThrow("[stub] unknown error");
  });

  it("passes a single user message with no systemPrompt", async () => {
    let capturedContext: PromptContext | undefined;
    const provider: WikiLLMProvider = {
      name: "stub",
      capabilities: () => ({
        streaming: false, tools: false, thinking: false,
        vision: false, modelListing: false, caching: false,
      }),
      async complete(ctx): Promise<PromptResult> {
        capturedContext = ctx;
        return makeStubResult();
      },
      async *stream(): AsyncGenerator<PromptStreamEvent, PromptResult> {
        return makeStubResult();
      },
    };
    await runPrompt(provider, "test prompt");
    expect(capturedContext?.messages).toEqual([{ role: "user", content: "test prompt" }]);
    expect(capturedContext?.systemPrompt).toBeUndefined();
  });

  it("forwards PromptCallOptions to complete", async () => {
    let capturedOptions: PromptCallOptions | undefined;
    const provider: WikiLLMProvider = {
      name: "stub",
      capabilities: () => ({
        streaming: false, tools: false, thinking: false,
        vision: false, modelListing: false, caching: false,
      }),
      async complete(_ctx, opts): Promise<PromptResult> {
        capturedOptions = opts;
        return makeStubResult();
      },
      async *stream(): AsyncGenerator<PromptStreamEvent, PromptResult> {
        return makeStubResult();
      },
    };
    await runPrompt(provider, "x", { model: "gpt-4.1", timeoutMs: 60_000 });
    expect(capturedOptions).toEqual({ model: "gpt-4.1", timeoutMs: 60_000 });
  });
});
