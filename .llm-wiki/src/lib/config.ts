import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

/**
 * LLM provider configuration.
 *
 * `provider` selects which adapter is used for all wiki LLM calls (flush,
 * compile, query, learn). Additional fields are provider-specific and ignored
 * when not relevant.
 */
export interface WikiLLMConfig {
  /**
   * Which LLM backend to use.
   * Must be one of the VALID_LLM_PROVIDERS list or loadConfig will throw.
   */
  provider: "copilot" | "openai" | "anthropic" | "ollama" | "llama_cpp" | "gemini" | "gemini_cli" | "claude_code" | "pi" | (string & {});
  /** Model name override. Provider default applies when omitted. */
  model?: string;
  /** API key for providers that require one (openai, anthropic). */
  apiKey?: string;
  /** Base URL override for self-hosted providers (ollama, llama_cpp). */
  baseUrl?: string;
  /** Per-call idle timeout in milliseconds. Default: 300 000 (5 min). */
  timeoutMs?: number;
}

/**
 * Wiki configuration schema.
 *
 * All sections are required and always merged from DEFAULT_CONFIG so every
 * field is defined — no optional-chaining needed at call sites.
 * Override via `<wikiRoot>/wiki.config.json` or by pointing `WIKI_CONFIG`
 * (or the `configPath` option) at an alternate file.
 */
export interface WikiConfig {
  flush: {
    /** Trigger a flush on sessionEnd. */
    onSessionEnd: boolean;
    /**
     * Trigger an additional background flush after this many tool entries
     * within a single session. `null` disables the watermark. Useful for
     * very long sessions to keep the buffer bounded.
     */
    watermarkToolCount: number | null;
  };
  linker: {
    /**
    * Strategies the linker may apply, in priority order. NER is opt-in
    * because alias + co-occurrence remain the conservative defaults.
     */
    strategies: LinkerStrategy[];
  };
  confirm: {
    /**
     * Which model the aha-confirmation prompt should target.
     *
     * - "fixed": always use `model` (cheap & deterministic, default).
     * - "session": follow the user's current session model (no override).
     */
    modelStrategy: "fixed" | "session";
    /** Model name when `modelStrategy === "fixed"`. */
    model: string;
  };
  diagnostics: {
    /**
     * Where dispatcher / handler errors are written.
     * - "stderr" (default): one line to stderr; lost on restart.
     * - "file": appended to `<wikiRoot>/daily/.diagnostics.jsonl`, lint-checkable.
     * - "both": stderr AND file.
     */
    sink: "stderr" | "file" | "both";
  };
  root: {
    /**
     * Path to the global treasure root.
     * `null` means "use WIKI_TREASURE_ROOT env var or ~/uV/treasure" (default).
     */
    path: string | null;
    /** Enable root fallback in wiki-query. Default: true. */
    fallback: boolean;
  };
  query: {
    /** Enable root fallback in /wiki-query. Default: true. */
    rootFallback: boolean;
    /**
     * Codebase tags used to filter root results.
     * Empty array means no filter (all root articles are eligible).
     */
    rootFilter: string[];
  };
  /** LLM provider selection and per-provider settings. */
  llm: WikiLLMConfig;
}

export type LinkerStrategy = "alias" | "co-occurrence" | "ner";

const VALID_LINKER_STRATEGIES: LinkerStrategy[] = ["alias", "co-occurrence", "ner"];
const VALID_SINKS: WikiConfig["diagnostics"]["sink"][] = ["stderr", "file", "both"];
const VALID_MODEL_STRATEGIES: WikiConfig["confirm"]["modelStrategy"][] = ["fixed", "session"];
const VALID_LLM_PROVIDERS = ["copilot", "openai", "anthropic", "ollama", "llama_cpp", "gemini", "gemini_cli", "claude_code", "pi"] as const;

export const DEFAULT_CONFIG: WikiConfig = {
  flush: { onSessionEnd: true, watermarkToolCount: null },
  linker: { strategies: ["alias", "co-occurrence"] },
  confirm: { modelStrategy: "fixed", model: "gpt-4.1" },
  diagnostics: { sink: "stderr" },
  root:  { path: null, fallback: true },
  query: { rootFallback: true, rootFilter: [] },
  llm: { provider: "copilot", timeoutMs: 300_000 },
};

export interface LoadConfigOptions {
  /** Override the config file location; absolute or relative to wikiRoot. */
  configPath?: string;
}

/**
 * Read `<wikiRoot>/wiki.config.json` (or the override) and return a fully
 * populated, validated config. Missing keys fall back to DEFAULT_CONFIG.
 *
 * Throws with the offending file path if the JSON is malformed or any value
 * fails validation.
 */
export function loadConfig(wikiRoot: string, options: LoadConfigOptions = {}): WikiConfig {
  const explicit = options.configPath ?? process.env.WIKI_CONFIG;
  const path = explicit
    ? (isAbsolute(explicit) ? explicit : resolve(wikiRoot, explicit))
    : join(wikiRoot, "wiki.config.json");

  if (!existsSync(path)) return clone(DEFAULT_CONFIG);

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new Error(`failed to parse ${path}: ${(err as Error).message}`);
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${path}: expected JSON object at root`);
  }

  return validate(merge(clone(DEFAULT_CONFIG), parsed as Partial<WikiConfig>, path), path);
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function merge(base: WikiConfig, override: Partial<WikiConfig>, path: string): WikiConfig {
  return {
    flush:       mergeSection(base.flush,       override.flush,       "flush",       path),
    linker:      mergeSection(base.linker,      override.linker,      "linker",      path),
    confirm:     mergeSection(base.confirm,     override.confirm,     "confirm",     path),
    diagnostics: mergeSection(base.diagnostics, override.diagnostics, "diagnostics", path),
    root:        mergeSection(base.root,        override.root,        "root",        path),
    query:       mergeSection(base.query,       override.query,       "query",       path),
    llm:         mergeSection(base.llm,         override.llm,         "llm",         path),
  };
}

function mergeSection<T extends object>(base: T, override: unknown, key: string, path: string): T {
  if (override === undefined) return { ...base };
  if (typeof override !== "object" || override === null || Array.isArray(override)) {
    throw new Error(`${path}: ${key} must be an object`);
  }
  return { ...base, ...(override as T) };
}

function validate(cfg: WikiConfig, path: string): WikiConfig {
  // flush
  if (typeof cfg.flush !== "object" || cfg.flush === null) {
    throw new Error(`${path}: flush must be an object`);
  }
  if (typeof cfg.flush.onSessionEnd !== "boolean") {
    throw new Error(`${path}: flush.onSessionEnd must be boolean`);
  }
  if (cfg.flush.watermarkToolCount !== null) {
    if (
      typeof cfg.flush.watermarkToolCount !== "number" ||
      !Number.isInteger(cfg.flush.watermarkToolCount) ||
      cfg.flush.watermarkToolCount <= 0
    ) {
      throw new Error(`${path}: flush.watermarkToolCount must be a positive integer or null`);
    }
  }

  // linker
  if (!Array.isArray(cfg.linker.strategies)) {
    throw new Error(`${path}: linker.strategies must be an array`);
  }
  for (const s of cfg.linker.strategies) {
    if (!VALID_LINKER_STRATEGIES.includes(s)) {
      throw new Error(
        `${path}: linker.strategies contains unknown value "${s}" (allowed: ${VALID_LINKER_STRATEGIES.join(", ")})`,
      );
    }
  }

  // confirm
  if (!VALID_MODEL_STRATEGIES.includes(cfg.confirm.modelStrategy)) {
    throw new Error(
      `${path}: confirm.modelStrategy must be one of ${VALID_MODEL_STRATEGIES.join(", ")}`,
    );
  }
  if (typeof cfg.confirm.model !== "string" || cfg.confirm.model.length === 0) {
    throw new Error(`${path}: confirm.model must be a non-empty string`);
  }

  // diagnostics
  if (!VALID_SINKS.includes(cfg.diagnostics.sink)) {
    throw new Error(
      `${path}: diagnostics.sink must be one of ${VALID_SINKS.join(", ")}`,
    );
  }

  // root
  if (cfg.root.path !== null && typeof cfg.root.path !== "string") {
    throw new Error(`${path}: root.path must be a string or null`);
  }
  if (typeof cfg.root.fallback !== "boolean") {
    throw new Error(`${path}: root.fallback must be boolean`);
  }

  // query
  if (typeof cfg.query.rootFallback !== "boolean") {
    throw new Error(`${path}: query.rootFallback must be boolean`);
  }
  if (!Array.isArray(cfg.query.rootFilter)) {
    throw new Error(`${path}: query.rootFilter must be an array`);
  }

  // llm
  if (typeof cfg.llm !== "object" || cfg.llm === null) {
    throw new Error(`${path}: llm must be an object`);
  }
  if (typeof cfg.llm.provider !== "string" || cfg.llm.provider.length === 0) {
    throw new Error(`${path}: llm.provider must be a non-empty string`);
  }
  if (!VALID_LLM_PROVIDERS.includes(cfg.llm.provider as (typeof VALID_LLM_PROVIDERS)[number])) {
    throw new Error(
      `${path}: llm.provider "${cfg.llm.provider}" is not supported ` +
      `(allowed: ${VALID_LLM_PROVIDERS.join(", ")})`,
    );
  }
  if (cfg.llm.timeoutMs !== undefined && (typeof cfg.llm.timeoutMs !== "number" || cfg.llm.timeoutMs <= 0)) {
    throw new Error(`${path}: llm.timeoutMs must be a positive number`);
  }

  return cfg;
}
