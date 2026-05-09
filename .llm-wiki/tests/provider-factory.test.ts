import { describe, expect, it } from "vitest";
import { createProvider, createWikiRunPrompt } from "../src/lib/provider-factory.js";
import { WikiProviderError } from "../src/lib/llm-provider.js";
import { AnthropicProvider } from "../src/lib/providers/anthropic-provider.js";
import { CopilotProvider } from "../src/lib/providers/copilot-provider.js";
import { OllamaProvider } from "../src/lib/providers/ollama-provider.js";
import { OpenAIProvider } from "../src/lib/providers/openai-provider.js";
import { DEFAULT_CONFIG } from "../src/lib/config.js";
import type { WikiConfig } from "../src/lib/config.js";

function configWith(provider: string, extra: Partial<WikiConfig["llm"]> = {}): WikiConfig {
  return {
    ...DEFAULT_CONFIG,
    llm: { ...DEFAULT_CONFIG.llm, provider: provider as WikiConfig["llm"]["provider"], ...extra },
  };
}

describe("createProvider", () => {
  it("returns a CopilotProvider for provider 'copilot'", () => {
    const provider = createProvider(configWith("copilot"), "/wiki");
    expect(provider).toBeInstanceOf(CopilotProvider);
  });

  it("returned copilot instance has name 'copilot'", () => {
    const provider = createProvider(configWith("copilot"), "/wiki");
    expect(provider.name).toBe("copilot");
  });

  it("returned instance satisfies WikiLLMProvider shape", () => {
    const provider = createProvider(configWith("copilot"), "/wiki");
    expect(typeof provider.complete).toBe("function");
    expect(typeof provider.stream).toBe("function");
    expect(typeof provider.capabilities).toBe("function");
    expect(typeof provider.name).toBe("string");
  });

  it("returns a new instance on each call (no singleton)", () => {
    const a = createProvider(configWith("copilot"), "/wiki");
    const b = createProvider(configWith("copilot"), "/wiki");
    expect(a).not.toBe(b);
  });

  it("returns an OpenAIProvider for provider 'openai'", () => {
    const provider = createProvider(configWith("openai", { apiKey: "test-key" }), "/wiki");
    expect(provider).toBeInstanceOf(OpenAIProvider);
    expect(provider.name).toBe("openai");
  });

  it("openai provider satisfies WikiLLMProvider shape", () => {
    const provider = createProvider(configWith("openai", { apiKey: "test-key" }), "/wiki");
    expect(typeof provider.complete).toBe("function");
    expect(typeof provider.stream).toBe("function");
    expect(typeof provider.capabilities).toBe("function");
    expect(typeof provider.listModels).toBe("function");
  });

  it("returns an AnthropicProvider for provider 'anthropic'", () => {
    const provider = createProvider(configWith("anthropic", { apiKey: "test-key" }), "/wiki");
    expect(provider).toBeInstanceOf(AnthropicProvider);
    expect(provider.name).toBe("anthropic");
  });

  it("anthropic provider satisfies WikiLLMProvider shape", () => {
    const provider = createProvider(configWith("anthropic", { apiKey: "test-key" }), "/wiki");
    expect(typeof provider.complete).toBe("function");
    expect(typeof provider.stream).toBe("function");
    expect(typeof provider.capabilities).toBe("function");
    expect(typeof provider.listModels).toBe("function");
  });

  it("anthropic capabilities(): thinking and caching are true", () => {
    const provider = createProvider(configWith("anthropic", { apiKey: "test-key" }), "/wiki");
    const caps = provider.capabilities();
    expect(caps.thinking).toBe(true);
    expect(caps.caching).toBe(true);
  });

  it("returns an OllamaProvider for provider 'ollama'", () => {
    const provider = createProvider(configWith("ollama"), "/wiki");
    expect(provider).toBeInstanceOf(OllamaProvider);
    expect(provider.name).toBe("ollama");
  });

  it("ollama provider satisfies WikiLLMProvider shape", () => {
    const provider = createProvider(configWith("ollama"), "/wiki");
    expect(typeof provider.complete).toBe("function");
    expect(typeof provider.stream).toBe("function");
    expect(typeof provider.capabilities).toBe("function");
    expect(typeof provider.listModels).toBe("function");
  });

  it("ollama capabilities(): caching false, thinking true", () => {
    const provider = createProvider(configWith("ollama"), "/wiki");
    const caps = provider.capabilities();
    expect(caps.caching).toBe(false);
    expect(caps.thinking).toBe(true);
  });

  it("returns LlamaCppProvider for 'llama_cpp'", () => {
    const provider = createProvider(configWith("llama_cpp"), "/wiki");
    expect(provider.name).toBe("llama_cpp");
  });

  it("returns GeminiProvider for 'gemini'", () => {
    const provider = createProvider(configWith("gemini"), "/wiki");
    expect(provider.name).toBe("gemini");
  });

  it("returns ClaudeCodeProvider for 'claude_code'", () => {
    const provider = createProvider(configWith("claude_code"), "/wiki");
    expect(provider.name).toBe("claude_code");
  });

  it("returns GeminiCliProvider for 'gemini_cli'", () => {
    const provider = createProvider(configWith("gemini_cli"), "/wiki");
    expect(provider.name).toBe("gemini_cli");
  });

  it("returns PiProvider for 'pi'", () => {
    const provider = createProvider(configWith("pi"), "/wiki");
    expect(provider.name).toBe("pi");
  });

  it("throws WikiProviderError for an unknown provider name", () => {
    expect(() => createProvider(configWith("unknown-ai"), "/wiki")).toThrow(WikiProviderError);
    expect(() => createProvider(configWith("unknown-ai"), "/wiki")).toThrow(/unknown-ai/);
  });
});

describe("createWikiRunPrompt", () => {
  it("returns a function", () => {
    const fn = createWikiRunPrompt(DEFAULT_CONFIG, "/wiki");
    expect(typeof fn).toBe("function");
  });
});
