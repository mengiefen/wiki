# PRD: Provider-Agnostic LLM Layer for `.llm-wiki`

**Status:** Draft  
**Scope:** `.llm-wiki/src/` only  
**Replaces:** Direct `@github/copilot-sdk` usage in `src/lib/copilot.ts`

---

## 1. Problem Statement

Every LLM call in the `.llm-wiki` system flows through a single function:

```typescript
// src/lib/copilot.ts
import { CopilotClient } from "@github/copilot-sdk";

export async function runHeadlessPrompt(prompt: string, opts?): Promise<string>
```

This is imported directly by `flush.ts`, `compile.ts`, `query.ts`, and `aha-flush.ts`.  
The package `@github/copilot-sdk` is a hard runtime dependency in `package.json`.

**Consequences:**
- Switching to another LLM (OpenAI, Anthropic, Ollama, llama.cpp) requires touching every call site.
- No configuration surface to select the active provider.
- Teams without GitHub Copilot access cannot run the system at all.
- The test-injection pattern (`runPrompt?: (prompt: string) => Promise<string>`) is already in place in all scripts but there is no real alternative implementation to inject.

---

## 2. Goals

| # | Goal |
|---|------|
| G1 | Define a minimal `ILLMProvider` interface as the sole abstraction over any LLM backend. |
| G2 | Ship first-class adapters for Copilot, OpenAI, Anthropic, Ollama, and llama.cpp. |
| G3 | Add an `llm` section to `WikiConfig` / `wiki.config.json` for provider selection and credentials. |
| G4 | Build a `ProviderFactory` that reads the config and returns the correct `ILLMProvider`. |
| G5 | Update all scripts to use the factory as the default `runPrompt`, replacing the direct Copilot import. |
| G6 | Keep full backward compatibility: `runHeadlessPrompt` stays importable; existing `runPrompt` injection points are unchanged. |
| G7 | Move `@github/copilot-sdk` from a required to an optional peer dependency. |
| G8 | All new code is covered by unit tests with no real HTTP calls. |

---

## 3. Affected Files

| File | Change |
|------|--------|
| `src/lib/copilot.ts` | Renamed → `src/lib/providers/copilot-provider.ts`; re-exported from `copilot.ts` for compat |
| `src/lib/llm-provider.ts` | **New** — `ILLMProvider` interface + `LLMProviderOptions` type |
| `src/lib/provider-factory.ts` | **New** — reads `WikiConfig.llm`, returns `ILLMProvider` |
| `src/lib/providers/copilot-provider.ts` | **New** — wraps existing `runHeadlessPrompt` logic |
| `src/lib/providers/openai-provider.ts` | **New** — uses `openai` npm package |
| `src/lib/providers/anthropic-provider.ts` | **New** — uses `@anthropic-ai/sdk` |
| `src/lib/providers/ollama-provider.ts` | **New** — plain HTTP to Ollama `/api/chat` |
| `src/lib/providers/llama-cpp-provider.ts` | **New** — OpenAI-compat client with custom `baseURL` |
| `src/lib/config.ts` | Add `llm` section to `WikiConfig` and `DEFAULT_CONFIG`; extend `validate()` |
| `src/scripts/flush.ts` | Default `runPrompt` → factory |
| `src/scripts/compile.ts` | Default `runPrompt` → factory |
| `src/scripts/query.ts` | Default `runPrompt` → factory |
| `src/scripts/learn.ts` | Default `runPrompt` → factory (via aha-flush) |
| `src/scripts/session-end.ts` | No LLM change; Copilot transcript discovery is separate concern |
| `package.json` | `@github/copilot-sdk` → `optionalDependencies`; add `openai`, `@anthropic-ai/sdk` as optional peers |
| `tests/provider-factory.test.ts` | **New** — factory selection logic |
| `tests/providers/openai-provider.test.ts` | **New** — adapter with mock HTTP |
| `tests/providers/anthropic-provider.test.ts` | **New** |
| `tests/providers/ollama-provider.test.ts` | **New** |
| `tests/providers/llama-cpp-provider.test.ts` | **New** |
| `docs/INTEGRATIONS.md` | Provider setup instructions per backend |
| `wiki.config.example.json` | Add `llm` section examples |

---

## 4. Interface Design

### 4.1 `ILLMProvider` (`src/lib/llm-provider.ts`)

```typescript
/**
 * Minimal contract every LLM provider adapter must satisfy.
 *
 * The wiki scripts only ever need a single round-trip: send a text prompt,
 * receive a text response. Additional capabilities (streaming, tool calls)
 * are explicitly out of scope for this layer.
 */
export interface ILLMProvider {
  /**
   * Send `prompt` to the underlying model and return the full response text.
   *
   * Args:
   *   prompt (string): The complete prompt to send.
   *   options (LLMCallOptions | undefined): Per-call overrides.
   *
   * Returns:
   *   Promise<string>: The model's response text, trimmed of leading/trailing whitespace.
   *
   * Throws:
   *   LLMProviderError: On timeout, auth failure, or unexpected API response.
   */
  complete(prompt: string, options?: LLMCallOptions): Promise<string>;

  /** Human-readable provider name used in logs and error messages. */
  readonly name: string;
}

export interface LLMCallOptions {
  /** Per-call timeout override in milliseconds. */
  timeoutMs?: number;
  /** Model override for this call only. */
  model?: string;
}

export class LLMProviderError extends Error {
  constructor(
    public readonly providerName: string,
    message: string,
    public readonly cause?: unknown,
  ) {
    super(`[${providerName}] ${message}`);
    this.name = "LLMProviderError";
  }
}
```

### 4.2 `WikiConfig.llm` section (`src/lib/config.ts`)

```typescript
llm: {
  /**
   * Which provider adapter to instantiate.
   *
   * - "copilot"   : GitHub Copilot SDK (default, requires @github/copilot-sdk)
   * - "openai"    : OpenAI API or any OpenAI-compatible endpoint
   * - "anthropic" : Anthropic Messages API
   * - "ollama"    : Local Ollama server
   * - "llama_cpp" : llama.cpp server (OpenAI-compat)
   */
  provider: "copilot" | "openai" | "anthropic" | "ollama" | "llama_cpp";

  /**
   * Model to use. Falls back to provider-specific default when omitted.
   * Examples: "gpt-4.1", "claude-opus-4-5", "llama3.2", "mistral"
   */
  model?: string;

  /**
   * API key. Read from env var LLM_API_KEY when omitted.
   * Not required for Ollama or llama.cpp (local).
   */
  apiKey?: string;

  /**
   * Base URL for the API endpoint.
   * Required for llama.cpp; optional for Ollama (default: http://localhost:11434).
   * Ignored by Copilot and Anthropic.
   */
  baseUrl?: string;

  /**
   * Default timeout for all LLM calls in milliseconds.
   * Scripts may override per-call. Default: 300000 (5 min).
   */
  timeoutMs?: number;
}
```

**`DEFAULT_CONFIG.llm`:**
```json
{
  "provider": "copilot",
  "timeoutMs": 300000
}
```

**`wiki.config.example.json` additions:**
```json
{
  "llm": {
    "provider": "openai",
    "model": "gpt-4.1",
    "apiKey": "${LLM_API_KEY}",
    "timeoutMs": 300000
  }
}
```

### 4.3 `ProviderFactory` (`src/lib/provider-factory.ts`)

```typescript
/**
 * Instantiate the configured LLM provider.
 *
 * Args:
 *   config (WikiConfig): Loaded wiki configuration.
 *   wikiRoot (string): Wiki root path (forwarded to providers that need it).
 *
 * Returns:
 *   ILLMProvider: Ready-to-use provider instance.
 *
 * Throws:
 *   Error: When the provider package is not installed or config is invalid.
 */
export function createProvider(config: WikiConfig, wikiRoot: string): ILLMProvider
```

Resolution order for API keys and models:
1. `config.llm.apiKey` / `config.llm.model`
2. Provider-specific env vars (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `LLM_API_KEY`)
3. Provider defaults

---

## 5. Provider Adapter Specifications

### 5.1 `CopilotProvider`

- **File:** `src/lib/providers/copilot-provider.ts`
- **Package:** `@github/copilot-sdk` (optional peer)
- **Implementation:** Wraps the existing `runHeadlessPrompt` logic verbatim; moves wiki-index injection hook here.
- **Guard:** Throws a clear "package not installed" error at construction time if `@github/copilot-sdk` is absent.
- **Backward compat:** `src/lib/copilot.ts` re-exports `runHeadlessPrompt` pointing at this adapter.

### 5.2 `OpenAIProvider`

- **File:** `src/lib/providers/openai-provider.ts`
- **Package:** `openai` (optional peer)
- **Models:** Any OpenAI-compatible model string; default `"gpt-4.1"`.
- **Config:** `apiKey`, `baseUrl` (for Azure, compatible endpoints), `model`, `timeoutMs`.
- **Method:** `client.chat.completions.create({ messages: [{role:"user", content: prompt}], model })`.
- **Also covers:** Azure OpenAI (via `baseUrl`), llama.cpp OpenAI-compat server.

### 5.3 `AnthropicProvider`

- **File:** `src/lib/providers/anthropic-provider.ts`
- **Package:** `@anthropic-ai/sdk` (optional peer)
- **Models:** Default `"claude-opus-4-5"`.
- **Config:** `apiKey`, `model`, `timeoutMs`.
- **Method:** `client.messages.create({ model, max_tokens, messages })`.

### 5.4 `OllamaProvider`

- **File:** `src/lib/providers/ollama-provider.ts`
- **Package:** No extra dependency — plain `fetch` to Ollama REST API.
- **Endpoint:** `POST ${baseUrl}/api/chat` (default `http://localhost:11434`).
- **Models:** Default `"llama3.2"`.
- **No API key required.**

### 5.5 `LlamaCppProvider`

- **File:** `src/lib/providers/llama-cpp-provider.ts`
- **Package:** Reuses `openai` package with custom `baseURL`.
- **Endpoint:** `${baseUrl}/v1` (e.g., `http://localhost:8080/v1`).
- **Config:** `baseUrl` required; `model` optional (llama.cpp ignores model field).
- **No API key required.**

---

## 6. Script Migration

All four affected scripts follow the same three-line change pattern:

```typescript
// BEFORE (e.g., flush.ts line 3 and 42):
import { runHeadlessPrompt } from "../lib/copilot.js";
// ...
const runPrompt = options.runPrompt ?? runHeadlessPrompt;

// AFTER:
import { createProvider } from "../lib/provider-factory.js";
import { loadConfig } from "../lib/config.js";
// ...
const runPrompt = options.runPrompt ??
  ((p: string) => createProvider(loadConfig(options.wikiRoot), options.wikiRoot).complete(p));
```

Scripts already accept `runPrompt` as an injectable; this change only affects what the default resolves to. Existing tests that pass stub functions are **not affected**.

---

## 7. Dependency Changes (`package.json`)

```json
{
  "dependencies": {
    // REMOVE @github/copilot-sdk from here
  },
  "optionalDependencies": {
    "@github/copilot-sdk": "^0.3.0"
  },
  "peerDependencies": {
    "openai": "^4.0.0",
    "@anthropic-ai/sdk": "^0.30.0"
  },
  "peerDependenciesMeta": {
    "@github/copilot-sdk": { "optional": true },
    "openai":              { "optional": true },
    "@anthropic-ai/sdk":   { "optional": true }
  }
}
```

Ollama and llama.cpp use `fetch` only — no extra packages needed.

---

## 8. Test Strategy

### New test files

| File | What it tests |
|------|---------------|
| `tests/provider-factory.test.ts` | Factory returns correct class per `config.llm.provider`; throws on unknown provider; throws when required package absent |
| `tests/providers/copilot-provider.test.ts` | Wraps existing `copilot-factory.test.ts` logic; validates backward compat re-export |
| `tests/providers/openai-provider.test.ts` | Stubs `openai` client; verifies prompt forwarding, timeout, error wrapping |
| `tests/providers/anthropic-provider.test.ts` | Stubs `@anthropic-ai/sdk`; same pattern |
| `tests/providers/ollama-provider.test.ts` | Mocks `fetch`; verifies JSON body shape and response extraction |
| `tests/providers/llama-cpp-provider.test.ts` | Reuses OpenAI stub with custom baseURL assertion |

### Existing tests — no changes needed

`flush-sdk.test.ts`, `compile-*.test.ts`, `query-*.test.ts` all inject `runPrompt` stubs. The default-provider change is transparent to them.

---

## 9. Backward Compatibility Checklist

| Item | Status |
|------|--------|
| `import { runHeadlessPrompt } from "../lib/copilot.js"` still works | ✅ Re-exported via compat shim |
| `runPrompt` injection in all scripts still works identically | ✅ Unchanged |
| Default behavior with existing `wiki.config.json` (no `llm` section) | ✅ Falls back to `provider: "copilot"` |
| Tests that stub `runPrompt` | ✅ Unaffected |
| CI without `@github/copilot-sdk` installed | ✅ Only fails if `provider: "copilot"` is resolved at runtime |

---

## 10. Ordered Task List

| # | Task | Depends on |
|---|------|-----------|
| 1 | Define `ILLMProvider` interface + `LLMProviderError` in `src/lib/llm-provider.ts` | — |
| 2 | Add `llm` section to `WikiConfig` + `DEFAULT_CONFIG` + validation in `config.ts` | 1 |
| 3 | Move Copilot logic → `src/lib/providers/copilot-provider.ts`; add backward-compat re-export in `copilot.ts` | 1 |
| 4 | Implement `OpenAIProvider` in `src/lib/providers/openai-provider.ts` | 1 |
| 5 | Implement `AnthropicProvider` in `src/lib/providers/anthropic-provider.ts` | 1 |
| 6 | Implement `OllamaProvider` in `src/lib/providers/ollama-provider.ts` | 1 |
| 7 | Implement `LlamaCppProvider` in `src/lib/providers/llama-cpp-provider.ts` | 4 (reuses openai package) |
| 8 | Build `ProviderFactory` in `src/lib/provider-factory.ts` | 2, 3, 4, 5, 6, 7 |
| 9 | Update `flush.ts`, `compile.ts`, `query.ts`, `learn.ts` to use factory default | 8 |
| 10 | Update `package.json`: move copilot-sdk to optional, add openai/anthropic as optional peers | — |
| 11 | Write unit tests for factory + each adapter | 8 |
| 12 | Update `docs/INTEGRATIONS.md` with per-provider setup instructions | 8 |
| 13 | Add `llm` section to `wiki.config.example.json` | 2 |

---

## 11. Provider Configuration Reference

### GitHub Copilot (default)
```json
{ "llm": { "provider": "copilot" } }
```
Requires: `@github/copilot-sdk` installed and active Copilot subscription.

### OpenAI
```json
{ "llm": { "provider": "openai", "model": "gpt-4.1", "apiKey": "sk-..." } }
```
Or set env var `OPENAI_API_KEY`.

### Anthropic
```json
{ "llm": { "provider": "anthropic", "model": "claude-opus-4-5", "apiKey": "sk-ant-..." } }
```
Or set env var `ANTHROPIC_API_KEY`.

### Ollama (local)
```json
{ "llm": { "provider": "ollama", "model": "llama3.2", "baseUrl": "http://localhost:11434" } }
```
No API key needed. Start server: `ollama serve`.

### llama.cpp (local)
```json
{ "llm": { "provider": "llama_cpp", "baseUrl": "http://localhost:8080" } }
```
No API key needed. Start server: `./llama-server -m model.gguf --port 8080`.

---

## 12. Context Files (read before each task)

Each task step has a corresponding Context7-sourced reference file the AI must read before writing code.

| Task step | Context file to read first |
|-----------|---------------------------|
| 1 — `ILLMProvider` interface | *(no SDK dependency — TypeScript only)* |
| 2 — `WikiConfig.llm` section | `docs/prd/context/openai-node-sdk.md` (config shape reference) |
| 3 — `CopilotProvider` | `docs/prd/context/copilot-sdk.md` |
| 4 — `OpenAIProvider` | `docs/prd/context/openai-node-sdk.md` |
| 5 — `AnthropicProvider` | `docs/prd/context/anthropic-sdk.md` |
| 6 — `OllamaProvider` | `docs/prd/context/ollama-api.md` |
| 7 — `LlamaCppProvider` | `docs/prd/context/llama-cpp-openai-compat.md` + `docs/prd/context/openai-node-sdk.md` |
| 8 — `ProviderFactory` | All context files |
| 9 — Script migration | `src/scripts/flush.ts`, `compile.ts`, `query.ts` (current source) |
| 11 — Tests | Corresponding context file per adapter |

---

## 13. TypeScript Implementation Skeletons

These skeletons are derived directly from the Context7 docs. Use them as the starting shape.

### `src/lib/llm-provider.ts`

```typescript
export interface ILLMProvider {
  readonly name: string;
  complete(prompt: string, options?: LLMCallOptions): Promise<string>;
}

export interface LLMCallOptions {
  timeoutMs?: number;
  model?: string;
}

export class LLMProviderError extends Error {
  constructor(
    public readonly providerName: string,
    message: string,
    public readonly cause?: unknown,
  ) {
    super(`[${providerName}] ${message}`);
    this.name = "LLMProviderError";
  }
}
```

---

### `src/lib/providers/openai-provider.ts`
> Read `docs/prd/context/openai-node-sdk.md` before editing this file.

```typescript
import type { ILLMProvider, LLMCallOptions } from "../llm-provider.js";
import { LLMProviderError } from "../llm-provider.js";

export class OpenAIProvider implements ILLMProvider {
  readonly name = "openai";

  constructor(private readonly config: {
    apiKey?: string;
    baseURL?: string;
    model?: string;
    timeoutMs?: number;
  }) {}

  async complete(prompt: string, options?: LLMCallOptions): Promise<string> {
    let OpenAI: typeof import("openai").default;
    try {
      ({ default: OpenAI } = await import("openai"));
    } catch {
      throw new LLMProviderError(this.name, "package 'openai' is not installed — run: npm install openai");
    }

    const client = new OpenAI({
      apiKey: this.config.apiKey ?? process.env["OPENAI_API_KEY"],
      baseURL: this.config.baseURL,
      timeout: options?.timeoutMs ?? this.config.timeoutMs ?? 300_000,
    });

    try {
      const completion = await client.chat.completions.create({
        model: options?.model ?? this.config.model ?? "gpt-4.1",
        messages: [{ role: "user", content: prompt }],
      });
      return completion.choices[0].message.content ?? "";
    } catch (err) {
      throw new LLMProviderError(this.name, (err as Error).message, err);
    }
  }
}
```

---

### `src/lib/providers/anthropic-provider.ts`
> Read `docs/prd/context/anthropic-sdk.md` before editing this file.

```typescript
import type { ILLMProvider, LLMCallOptions } from "../llm-provider.js";
import { LLMProviderError } from "../llm-provider.js";

export class AnthropicProvider implements ILLMProvider {
  readonly name = "anthropic";

  constructor(private readonly config: {
    apiKey?: string;
    model?: string;
    timeoutMs?: number;
    maxTokens?: number;
  }) {}

  async complete(prompt: string, options?: LLMCallOptions): Promise<string> {
    let Anthropic: typeof import("@anthropic-ai/sdk").default;
    try {
      ({ default: Anthropic } = await import("@anthropic-ai/sdk"));
    } catch {
      throw new LLMProviderError(this.name, "package '@anthropic-ai/sdk' is not installed — run: npm install @anthropic-ai/sdk");
    }

    const client = new Anthropic({
      apiKey: this.config.apiKey ?? process.env["ANTHROPIC_API_KEY"],
    });

    try {
      const message = await client.messages.create({
        model: options?.model ?? this.config.model ?? "claude-opus-4-6",
        max_tokens: this.config.maxTokens ?? 4096,  // required by Anthropic API
        messages: [{ role: "user", content: prompt }],
      });
      // response text is at content[0].text (not choices[0].message.content)
      const block = message.content[0];
      return block.type === "text" ? block.text : "";
    } catch (err) {
      throw new LLMProviderError(this.name, (err as Error).message, err);
    }
  }
}
```

---

### `src/lib/providers/ollama-provider.ts`
> Read `docs/prd/context/ollama-api.md` before editing this file.

```typescript
import type { ILLMProvider, LLMCallOptions } from "../llm-provider.js";
import { LLMProviderError } from "../llm-provider.js";

export class OllamaProvider implements ILLMProvider {
  readonly name = "ollama";

  constructor(private readonly config: {
    baseUrl?: string;
    model?: string;
    timeoutMs?: number;
  }) {}

  async complete(prompt: string, options?: LLMCallOptions): Promise<string> {
    const baseUrl = this.config.baseUrl ?? "http://localhost:11434";
    const model = options?.model ?? this.config.model ?? "llama3.2";
    const timeoutMs = options?.timeoutMs ?? this.config.timeoutMs ?? 300_000;

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: prompt }],
          stream: false,  // must be false for single blocking response
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new LLMProviderError(this.name, `fetch failed: ${(err as Error).message}`, err);
    }

    if (!response.ok) {
      throw new LLMProviderError(this.name, `HTTP ${response.status}: ${await response.text()}`);
    }

    const data = await response.json() as { message: { content: string }; done: boolean };
    return data.message.content;
  }
}
```

---

### `src/lib/providers/llama-cpp-provider.ts`
> Read `docs/prd/context/llama-cpp-openai-compat.md` before editing this file.

```typescript
import { OpenAIProvider } from "./openai-provider.js";
import type { ILLMProvider, LLMCallOptions } from "../llm-provider.js";

// llama.cpp uses the OpenAI-compatible /v1 endpoint.
// Reuses OpenAIProvider with a mandatory baseURL and a placeholder apiKey.
export class LlamaCppProvider implements ILLMProvider {
  readonly name = "llama_cpp";
  private readonly inner: OpenAIProvider;

  constructor(config: { baseUrl: string; model?: string; timeoutMs?: number }) {
    this.inner = new OpenAIProvider({
      baseURL: `${config.baseUrl}/v1`,
      apiKey: "llama-cpp",        // required by openai SDK, ignored by server
      model: config.model ?? "local",  // llama-server ignores model field
      timeoutMs: config.timeoutMs,
    });
  }

  complete(prompt: string, options?: LLMCallOptions): Promise<string> {
    return this.inner.complete(prompt, options);
  }
}
```

---

### `src/lib/providers/copilot-provider.ts`
> Read `docs/prd/context/copilot-sdk.md` before editing this file.

```typescript
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ILLMProvider, LLMCallOptions } from "../llm-provider.js";
import { LLMProviderError } from "../llm-provider.js";

export class CopilotProvider implements ILLMProvider {
  readonly name = "copilot";

  constructor(private readonly config: {
    model?: string;
    timeoutMs?: number;
    wikiRoot?: string;
  }) {}

  async complete(prompt: string, options?: LLMCallOptions): Promise<string> {
    let sdk: typeof import("@github/copilot-sdk");
    try {
      sdk = await import("@github/copilot-sdk");
    } catch {
      throw new LLMProviderError(this.name, "package '@github/copilot-sdk' is not installed");
    }

    const { CopilotClient, approveAll } = sdk;
    const client = new CopilotClient();
    await client.start();

    try {
      const hooks: Record<string, unknown> = {};
      if (this.config.wikiRoot) {
        const wikiRoot = this.config.wikiRoot;
        hooks["onSessionStart"] = async () => {
          const indexPath = join(wikiRoot, "knowledge", "index.md");
          if (!existsSync(indexPath)) return null;
          const index = readFileSync(indexPath, "utf8");
          return { additionalContext: `=== WIKI INDEX ===\n${index}\n=== END WIKI INDEX ===` };
        };
      }

      const session = await client.createSession({
        onPermissionRequest: approveAll,
        ...(options?.model ?? this.config.model ? { model: options?.model ?? this.config.model } : {}),
        ...(Object.keys(hooks).length > 0 ? { hooks } : {}),
      });

      try {
        const response = await session.sendAndWait(
          { prompt },
          options?.timeoutMs ?? this.config.timeoutMs ?? 300_000,
        );
        return response?.data.content ?? "";
      } finally {
        await session.disconnect();
      }
    } catch (err) {
      if (err instanceof LLMProviderError) throw err;
      throw new LLMProviderError(this.name, (err as Error).message, err);
    } finally {
      await client.stop();
    }
  }
}

// Backward-compat shim — keeps all existing imports working
export async function runHeadlessPrompt(
