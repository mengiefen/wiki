import type { WikiConfig } from "./config.js";
import type { WikiLLMProvider } from "./llm-provider.js";
import { WikiProviderError, runPrompt } from "./llm-provider.js";
import { AnthropicProvider } from "./providers/anthropic-provider.js";
import { ClaudeCodeProvider } from "./providers/claude-code-provider.js";
import { CopilotProvider } from "./providers/copilot-provider.js";
import { GeminiProvider } from "./providers/gemini-provider.js";
import { LlamaCppProvider } from "./providers/llama-cpp-provider.js";
import { OllamaProvider } from "./providers/ollama-provider.js";
import { PiProvider } from "./providers/pi-provider.js";
import { GeminiCliProvider } from "./providers/gemini-cli-provider.js";
import { OpenAIProvider } from "./providers/openai-provider.js";

/**
 * Instantiate the WikiLLMProvider configured in WikiConfig.llm.
 *
 * Phase 1 supports "copilot" only. Additional providers ("openai",
 * "anthropic", "ollama", "llama_cpp") are wired in subsequent phases —
 * calling createProvider with those names before they are implemented throws
 * WikiProviderError with a clear "not yet implemented" message so the gap
 * is immediately visible rather than silently falling back.
 *
 * @param config   Full wiki config (llm section drives provider selection).
 * @param wikiRoot Absolute path to the wiki root used for onSessionStart injection.
 * @returns A fresh WikiLLMProvider instance (one per call — no singleton).
 */
export function createProvider(config: WikiConfig, wikiRoot: string): WikiLLMProvider {
  const { provider } = config.llm;

  switch (provider) {
    case "copilot":
      return new CopilotProvider({ wikiRoot });

    case "openai":
      return new OpenAIProvider({
        apiKey: config.llm.apiKey,
        baseUrl: config.llm.baseUrl,
        model: config.llm.model,
        timeoutMs: config.llm.timeoutMs,
      });

    case "anthropic":
      return new AnthropicProvider({
        apiKey: config.llm.apiKey,
        baseUrl: config.llm.baseUrl,
        model: config.llm.model,
        timeoutMs: config.llm.timeoutMs,
      });

    case "ollama":
      return new OllamaProvider({
        baseUrl: config.llm.baseUrl,
        model: config.llm.model,
        timeoutMs: config.llm.timeoutMs,
      });

    case "llama_cpp":
      return new LlamaCppProvider({
        model: config.llm.model,
        cacheDir: config.llm.baseUrl, // baseUrl repurposed as cacheDir override
        timeoutMs: config.llm.timeoutMs,
      });

    case "gemini":
      return new GeminiProvider({
        apiKey: config.llm.apiKey,
        model: config.llm.model,
        timeoutMs: config.llm.timeoutMs,
      });

    case "gemini_cli":
      return new GeminiCliProvider({
        model: config.llm.model,
        timeoutMs: config.llm.timeoutMs,
      });

    case "claude_code":
      return new ClaudeCodeProvider({
        model: config.llm.model,
        timeoutMs: config.llm.timeoutMs,
      });

    case "pi":
      return new PiProvider({
        model: config.llm.model,
        apiKey: config.llm.apiKey,
        timeoutMs: config.llm.timeoutMs,
      });

    default:
      throw new WikiProviderError(
        provider,
        `unknown provider "${provider}". ` +
        `Allowed values: copilot, openai, anthropic, ollama, llama_cpp, gemini, gemini_cli, claude_code, pi.`,
      );
  }
}

/**
 * Convenience wrapper for scripts: creates the configured provider and returns
 * a `(prompt: string) => Promise<string>` function bound to WikiConfig.llm
 * options (model, timeoutMs). This is the value scripts assign to their
 * `runPrompt` default so the injection contract is unchanged.
 */
export function createWikiRunPrompt(
  config: WikiConfig,
  wikiRoot: string,
): (prompt: string) => Promise<string> {
  const provider = createProvider(config, wikiRoot);
  const opts = {
    model: config.llm.model,
    timeoutMs: config.llm.timeoutMs,
  };
  return (prompt: string) => runPrompt(provider, prompt, opts);
}
