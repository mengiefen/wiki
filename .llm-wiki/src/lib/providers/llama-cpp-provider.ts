/**
 * WikiLLMProvider backed by node-llama-cpp (local GGUF models).
 *
 * Model resolution order:
 *   1. `options.model` (PromptCallOptions override, full path or bare filename)
 *   2. `options.model` (constructor option, full path or bare filename)
 *   3. `LLAMA_CPP_MODEL` env var (full path or bare filename in cacheDir)
 *   4. Auto-detect: first non-mmproj .gguf in the platform cache dir,
 *      preferring higher-quality quantisations (Q4_K_M > Q4 > Q3 …).
 *
 * Platform cache dir (where node-llama-cpp stores downloaded models):
 *   macOS:   ~/Library/Caches/llama.cpp/
 *   Linux:   ~/.cache/llama.cpp/
 *   Windows: %LocalAppData%\llama.cpp\
 *
 * Override cache dir:
 *   - `options.cacheDir` constructor option
 *   - `LLAMA_CPP_CACHE_DIR` env var
 *
 * Resource lifecycle (per-provider):
 *   LlamaInstance   – lazily initialised, singleton
 *   LlamaModel      – lazily loaded per modelPath, cached
 *   LlamaContext + LlamaChatSession – fresh per complete()/stream() call,
 *                                      disposed after each call
 *
 * Capabilities: streaming, modelListing.
 * Not supported: tools, vision, thinking, caching.
 *
 * Vision note: listModels() reports `input: ["text","image"]` when a companion
 * mmproj file exists, but the provider does not yet load the projector during
 * inference (image blocks in PromptContext are silently dropped).
 */

import { existsSync, readdirSync } from "node:fs";
import { basename, extname, isAbsolute, join } from "node:path";
import { homedir, platform } from "node:os";

import type {
  PromptCallOptions,
  PromptContext,
  PromptMessage,
  PromptResult,
  PromptStreamEvent,
  PromptTextBlock,
  WikiLLMProvider,
  WikiModelInfo,
  WikiProviderCapabilities,
} from "../llm-provider.js";
import { WikiProviderError } from "../llm-provider.js";

// ---------------------------------------------------------------------------
// Injectable interface types (mimic node-llama-cpp shapes we depend on)
// ---------------------------------------------------------------------------

/**
 * A single chat session wrapping a `LlamaChatSession` instance.
 * Tests inject a fake; production wraps the real SDK object.
 */
export interface LlamaCppSessionLike {
  /** Restore prior conversation turns before calling prompt(). */
  setChatHistory(history: LlamaChatHistoryItem[]): void;
  /** Generate the next response. Streams tokens via `options.onTextChunk`. */
  prompt(text: string, options: LlamaCppPromptOptions): Promise<string>;
  /** Release the underlying `LlamaContext` (the parent model is kept). */
  dispose(): Promise<void>;
}

/** Minimal union of `ChatHistoryItem` from node-llama-cpp. */
export type LlamaChatHistoryItem =
  | { type: "user"; text: string }
  | { type: "model"; response: string[] }
  | { type: "system"; text: string };

/** Subset of node-llama-cpp `LlamaChatPromptOptions` we forward. */
export interface LlamaCppPromptOptions {
  onTextChunk?: (chunk: string) => void;
  signal?: AbortSignal;
  /** When true, generation stops cleanly instead of throwing on abort. */
  stopOnAbortSignal?: boolean;
  temperature?: number;
  maxTokens?: number;
}

/** Metadata about a locally-discovered GGUF model file. */
export interface LlamaCppModelEntry {
  /** Filename without .gguf extension (e.g. "gemma-4-E4B-it-Q4_K_M"). */
  id: string;
  /** Absolute path to the .gguf file. */
  path: string;
  /** Token context window size from GGUF metadata (`undefined` when unreadable). */
  contextSize?: number;
  /** True when a companion mmproj (vision projector) .gguf exists in the same dir. */
  hasVision: boolean;
  /** Architecture type string from GGUF metadata (e.g. "gemma2", "llama"). */
  architectureType?: string;
}

/**
 * Minimal client interface for the llama.cpp backend.
 * The real implementation uses node-llama-cpp; tests inject a fake.
 */
export interface LlamaCppClientLike {
  /** Load the model at `modelPath` and return a fresh chat session. */
  createSession(modelPath: string, systemPrompt?: string): Promise<LlamaCppSessionLike>;
  /** Discover all non-mmproj .gguf files in `cacheDir`. */
  listModels(cacheDir: string): Promise<LlamaCppModelEntry[]>;
}

// ---------------------------------------------------------------------------
// Provider options
// ---------------------------------------------------------------------------

export interface LlamaCppProviderOptions {
  /**
   * Full path to a .gguf file, OR a bare filename (with or without .gguf)
   * looked up in `cacheDir`. Falls back to `LLAMA_CPP_MODEL` env var, then
   * auto-detection.
   */
  model?: string;
  /**
   * Directory to scan for .gguf files.
   * Falls back to `LLAMA_CPP_CACHE_DIR` env var, then the platform default.
   */
  cacheDir?: string;
  /** Per-call idle timeout in milliseconds (informational; use AbortSignal). */
  timeoutMs?: number;
  /**
   * Factory injected by tests to avoid loading the real node-llama-cpp SDK.
   * Production leaves this undefined — `RealLlamaCppClient` is used lazily.
   */
  clientFactory?: () => LlamaCppClientLike;
}

// ---------------------------------------------------------------------------
// Platform & filename utilities
// ---------------------------------------------------------------------------

/** Returns the platform-default llama.cpp model cache directory. */
function defaultCacheDir(): string {
  const p = platform();
  if (p === "darwin") return join(homedir(), "Library", "Caches", "llama.cpp");
  if (p === "win32") {
    return join(
      process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"),
      "llama.cpp",
    );
  }
  return join(homedir(), ".cache", "llama.cpp");
}

/** Returns true when the filename looks like a vision projector (mmproj). */
function isMmproj(name: string): boolean {
  return name.toLowerCase().includes("mmproj");
}

/**
 * Returns true when `modelBase` has a companion mmproj in `allBases`.
 *
 * node-llama-cpp saves files as `{repo_slug}_{original_filename}`.
 * A model and its projector share a common `{repo_slug}_` prefix:
 *   unsloth_gemma-4-E4B-it-GGUF_gemma-4-E4B-it-Q4_K_M  ← model
 *   unsloth_gemma-4-E4B-it-GGUF_mmproj-F16              ← projector
 *
 * We detect this by finding the prefix up to the "mmproj" substring in
 * the projector filename and checking that the model name starts with it.
 */
function hasMmprojSibling(modelBase: string, allBases: string[]): boolean {
  for (const b of allBases) {
    if (!isMmproj(b)) continue;
    const idx = b.toLowerCase().indexOf("mmproj");
    if (idx <= 0) continue;
    const prefix = b.slice(0, idx); // e.g. "unsloth_gemma-4-E4B-it-GGUF_"
    if (modelBase.startsWith(prefix)) return true;
  }
  return false;
}

/** Rough rank for quantisation quality (higher = prefer). */
function quantRank(filename: string): number {
  const lower = filename.toLowerCase();
  if (lower.includes("f32")) return 32;
  if (lower.includes("f16") || lower.includes("fp16")) return 16;
  if (lower.includes("bf16")) return 14;
  if (lower.includes("q8")) return 8;
  if (lower.includes("q6")) return 6;
  if (lower.includes("q5")) return 5;
  if (lower.includes("q4_k_m")) return 44; // preferred 4-bit variant
  if (lower.includes("q4")) return 4;
  if (lower.includes("q3")) return 3;
  if (lower.includes("q2")) return 2;
  return 0;
}

// ---------------------------------------------------------------------------
// Message conversion helpers
// ---------------------------------------------------------------------------

function extractText(content: PromptMessage["content"]): string {
  if (typeof content === "string") return content;
  return content
    .filter((b): b is PromptTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}

/** Convert PromptMessage[] (excluding last) to LlamaChatHistoryItem[]. */
function buildChatHistory(messages: PromptMessage[]): LlamaChatHistoryItem[] {
  const history: LlamaChatHistoryItem[] = [];
  for (const msg of messages) {
    if (msg.role === "user") {
      history.push({ type: "user", text: extractText(msg.content) });
    } else if (msg.role === "assistant") {
      history.push({ type: "model", response: [extractText(msg.content)] });
    }
  }
  return history;
}

// ---------------------------------------------------------------------------
// LlamaCppProvider
// ---------------------------------------------------------------------------

/**
 * WikiLLMProvider implementation backed by node-llama-cpp.
 *
 * Runs local GGUF models with streaming via the SDK's `onTextChunk` callback,
 * bridged into the `AsyncGenerator<PromptStreamEvent>` contract.
 */
export class LlamaCppProvider implements WikiLLMProvider {
  readonly name = "llama_cpp";

  private readonly options: LlamaCppProviderOptions;
  private lazyClient: LlamaCppClientLike | undefined;

  constructor(options: LlamaCppProviderOptions = {}) {
    this.options = options;
  }

  capabilities(): WikiProviderCapabilities {
    return {
      streaming: true,
      tools: false,
      vision: false,
      thinking: false,
      modelListing: true,
      caching: false,
    };
  }

  async complete(
    context: PromptContext,
    options: PromptCallOptions = {},
  ): Promise<PromptResult> {
    const modelPath = this.resolveModelPath(options.model);
    const client = this.getClient();

    const history = buildChatHistory(context.messages.slice(0, -1));
    const last = context.messages[context.messages.length - 1];
    const lastText = last ? extractText(last.content) : "";

    let session: LlamaCppSessionLike | undefined;
    try {
      session = await client.createSession(modelPath, context.systemPrompt);
      if (history.length > 0) session.setChatHistory(history);

      const text = await session.prompt(lastText, {
        signal: options.signal,
        stopOnAbortSignal: options.signal != null,
        temperature: options.temperature,
        maxTokens: options.maxTokens,
      });

      return {
        text,
        content: text ? [{ type: "text", text }] : [],
        stopReason: "stop",
        provider: this.name,
        model: modelPath,
        timestamp: Date.now(),
      };
    } catch (err) {
      return {
        text: "",
        content: [],
        stopReason: "error",
        provider: this.name,
        model: modelPath,
        timestamp: Date.now(),
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    } finally {
      await session?.dispose();
    }
  }

  stream(
    context: PromptContext,
    options: PromptCallOptions = {},
  ): AsyncGenerator<PromptStreamEvent, PromptResult> {
    const self = this;
    return (async function* (): AsyncGenerator<PromptStreamEvent, PromptResult> {
      const modelPath = self.resolveModelPath(options.model);
      yield { type: "start", partial: { provider: self.name, model: modelPath } };

      const client = self.getClient();
      const history = buildChatHistory(context.messages.slice(0, -1));
      const last = context.messages[context.messages.length - 1];
      const lastText = last ? extractText(last.content) : "";

      let session: LlamaCppSessionLike | undefined;
      let fullText = "";

      try {
        session = await client.createSession(modelPath, context.systemPrompt);
        if (history.length > 0) session.setChatHistory(history);

        // Bridge onTextChunk callback → async generator yields.
        // We keep a queue of chunks and a resolver for the consumer to
        // await when the queue is empty but generation is still running.
        const chunkQueue: string[] = [];
        let pendingResolve: (() => void) | null = null;
        let promptDone = false;
        let promptError: unknown = null;

        const promptPromise = session
          .prompt(lastText, {
            signal: options.signal,
            stopOnAbortSignal: options.signal != null,
            temperature: options.temperature,
            maxTokens: options.maxTokens,
            onTextChunk(chunk: string) {
              chunkQueue.push(chunk);
              const r = pendingResolve;
              pendingResolve = null;
              r?.();
            },
          })
          .then((text) => {
            fullText = text;
            promptDone = true;
            const r = pendingResolve;
            pendingResolve = null;
            r?.();
          })
          .catch((err) => {
            promptError = err;
            promptDone = true;
            const r = pendingResolve;
            pendingResolve = null;
            r?.();
          });

        void promptPromise;

        let pos = 0;
        let accText = "";

        while (true) {
          if (pos < chunkQueue.length) {
            const delta = chunkQueue[pos++];
            accText += delta;
            yield {
              type: "text_delta",
              contentIndex: 0,
              delta,
              partial: { text: accText, provider: self.name },
            };
            continue;
          }
          if (promptDone) break;
          await new Promise<void>((resolve) => {
            pendingResolve = resolve;
          });
        }

        if (promptError) {
          const errResult: PromptResult = {
            text: fullText || accText,
            content:
              fullText || accText
                ? [{ type: "text", text: fullText || accText }]
                : [],
            stopReason: "error",
            provider: self.name,
            model: modelPath,
            timestamp: Date.now(),
            errorMessage:
              promptError instanceof Error
                ? promptError.message
                : String(promptError),
          };
          yield { type: "error", result: errResult };
          return errResult;
        }

        const finalText = fullText || accText;
        const result: PromptResult = {
          text: finalText,
          content: finalText ? [{ type: "text" as const, text: finalText }] : [],
          stopReason: "stop" as const,
          provider: self.name,
          model: modelPath,
          timestamp: Date.now(),
        };
        yield { type: "done", result };
        return result;
      } catch (err) {
        const errResult: PromptResult = {
          text: fullText,
          content: fullText ? [{ type: "text", text: fullText }] : [],
          stopReason: "error",
          provider: self.name,
          model: modelPath,
          timestamp: Date.now(),
          errorMessage: err instanceof Error ? err.message : String(err),
        };
        yield { type: "error", result: errResult };
        return errResult;
      } finally {
        await session?.dispose();
      }
    })();
  }

  async listModels(): Promise<WikiModelInfo[]> {
    const cacheDir = this.resolveCacheDir();
    const client = this.getClient();
    try {
      const entries = await client.listModels(cacheDir);
      return entries.map((e) => {
        const info: WikiModelInfo = {
          id: e.path,
          name: e.id,
          input: e.hasVision ? ["text", "image"] : ["text"],
        };
        if (e.contextSize !== undefined) info.contextWindow = e.contextSize;
        return info;
      });
    } catch (err) {
      throw new WikiProviderError(
        this.name,
        `listModels failed: ${err instanceof Error ? err.message : String(err)}`,
        err,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private getClient(): LlamaCppClientLike {
    if (this.options.clientFactory) return this.options.clientFactory();
    if (!this.lazyClient) this.lazyClient = new RealLlamaCppClient();
    return this.lazyClient;
  }

  private resolveCacheDir(): string {
    return (
      this.options.cacheDir ??
      process.env.LLAMA_CPP_CACHE_DIR ??
      defaultCacheDir()
    );
  }

  /**
   * Resolve the model path for a call.
   *
   * Resolution order:
   *   1. `callModel` (PromptCallOptions.model — per-call override)
   *   2. `options.model` (constructor — provider default)
   *   3. `LLAMA_CPP_MODEL` env var
   *   4. Auto-detect: highest-ranked non-mmproj .gguf in cacheDir
   *
   * A bare filename (no path separators) is looked up in `cacheDir`.
   */
  resolveModelPath(callModel?: string): string {
    const candidate =
      callModel ?? this.options.model ?? process.env.LLAMA_CPP_MODEL;

    if (candidate) {
      if (
        isAbsolute(candidate) ||
        candidate.includes("/") ||
        candidate.includes("\\")
      ) {
        return candidate;
      }
      // Bare filename → look up in cacheDir
      const cacheDir = this.resolveCacheDir();
      const withExt = candidate.endsWith(".gguf")
        ? candidate
        : `${candidate}.gguf`;
      const full = join(cacheDir, withExt);
      return existsSync(full) ? full : join(cacheDir, candidate);
    }

    return this.autoDetectModel();
  }

  /** Scan cacheDir and return the path of the best non-mmproj .gguf. */
  private autoDetectModel(): string {
    const cacheDir = this.resolveCacheDir();
    if (!existsSync(cacheDir)) {
      throw new WikiProviderError(
        this.name,
        `llama.cpp cache dir not found: ${cacheDir}. ` +
          `Set LLAMA_CPP_MODEL to a model path or download a GGUF model.`,
      );
    }

    const files = readdirSync(cacheDir).filter(
      (f) => extname(f).toLowerCase() === ".gguf" && !isMmproj(f),
    );

    if (files.length === 0) {
      throw new WikiProviderError(
        this.name,
        `No .gguf model files found in ${cacheDir}. ` +
          `Download a GGUF model or set LLAMA_CPP_MODEL.`,
      );
    }

    const sorted = [...files].sort((a, b) => quantRank(b) - quantRank(a));
    return join(cacheDir, sorted[0]);
  }
}

// ---------------------------------------------------------------------------
// Real client — node-llama-cpp SDK
// ---------------------------------------------------------------------------

/**
 * Production `LlamaCppClientLike` backed by the node-llama-cpp npm package.
 *
 * node-llama-cpp is ESM-only with top-level await, so it must be loaded via
 * dynamic `import()` rather than `require()`.
 *
 * LlamaInstance and LlamaModel are cached across calls to avoid reloading the
 * weights. LlamaContext is created fresh per call and disposed afterwards.
 */
class RealLlamaCppClient implements LlamaCppClientLike {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private llamaInstance: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private readonly modelCache = new Map<string, any>();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async getLlamaInstance(): Promise<any> {
    if (!this.llamaInstance) {
      const { getLlama } = await import("node-llama-cpp");
      this.llamaInstance = await getLlama();
    }
    return this.llamaInstance;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async getModel(modelPath: string): Promise<any> {
    if (!this.modelCache.has(modelPath)) {
      const llama = await this.getLlamaInstance();
      const model = await llama.loadModel({ modelPath });
      this.modelCache.set(modelPath, model);
    }
    return this.modelCache.get(modelPath);
  }

  async createSession(
    modelPath: string,
    systemPrompt?: string,
  ): Promise<LlamaCppSessionLike> {
    const { LlamaChatSession } = await import("node-llama-cpp");
    const model = await this.getModel(modelPath);
    const context = await model.createContext();
    const session = new LlamaChatSession({
      contextSequence: context.getSequence(),
      ...(systemPrompt ? { systemPrompt } : {}),
    });

    return {
      setChatHistory(history: LlamaChatHistoryItem[]): void {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (session as any).setChatHistory(history);
      },
      prompt(text: string, options: LlamaCppPromptOptions): Promise<string> {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (session as any).prompt(text, options);
      },
      async dispose(): Promise<void> {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (context as any).dispose();
      },
    };
  }

  async listModels(cacheDir: string): Promise<LlamaCppModelEntry[]> {
    if (!existsSync(cacheDir)) return [];

    const { readGgufFileInfo } = await import("node-llama-cpp");

    const allFiles = readdirSync(cacheDir);
    const ggufFiles = allFiles.filter(
      (f) => extname(f).toLowerCase() === ".gguf",
    );
    const ggufBases = ggufFiles.map((f) => basename(f, ".gguf"));
    const modelFiles = ggufFiles.filter((f) => !isMmproj(f));

    const entries: LlamaCppModelEntry[] = [];

    for (const file of modelFiles) {
      const filePath = join(cacheDir, file);
      const fileBase = basename(file, ".gguf");
      const hasVision = hasMmprojSibling(fileBase, ggufBases);

      let architectureType: string | undefined;
      let contextSize: number | undefined;

      try {
        // readGgufFileInfo reads only the GGUF header — fast, no full load.
        const { GgufInsights } = await import("node-llama-cpp");
        const info = await readGgufFileInfo(filePath);
        architectureType = info.metadata?.general?.architecture as string | undefined;

        // GgufInsights.trainContextSize reads the architecture-specific
        // context_length field from the parsed GGUF metadata.
        const insights = await GgufInsights.from(info);
        contextSize = insights.trainContextSize;
      } catch {
        // Metadata read failure is non-fatal — model still listed without size.
      }

      entries.push({ id: fileBase, path: filePath, hasVision, architectureType, contextSize });
    }

    return entries;
  }
}
