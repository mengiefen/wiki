/**
 * src/lib/multi-index.ts
 *
 * Local-first knowledge query with transparent global root fallback.
 *
 * @remarks
 * Implements the two-tier query flow described in PRD-hierarchical-knowledge:
 *
 * 1. Query the **local** `knowledge/index.md` via {@link runQuery}.
 * 2. If the answer is a _hit_ (covered by the index) → return `[local] answer`.
 * 3. Otherwise, if `rootFallback` is enabled, query the **treasure root**.
 *    - Hit → return `[root] answer`.
 *    - Miss → return {@link NOT_FOUND_MESSAGE} with `tier: "none"`.
 *
 * Hit detection is delegated to {@link isLikelyHit}, which can be overridden
 * via {@link QueryFallbackOptions.isHit} for deterministic testing.
 *
 * @example
 * ```ts
 * const result = await queryWithFallback({
 *   question: "ports-first design",
 *   localWikiRoot: "/projects/myapp/.llm-wiki",
 *   treasureRoot: "/home/user/uV/treasure",
 * });
 * console.log(result.formatted); // "[local] Ports-first separates domain from I/O."
 * ```
 */

import { runQuery } from "../scripts/query.js";

// ---------------------------------------------------------------------------
// Public constants
// ---------------------------------------------------------------------------

/**
 * The human-readable message returned as `formatted` when neither the local
 * nor the root knowledge index covers the query.
 *
 * Exported so callers can match against it without hardcoding the string.
 */
export const NOT_FOUND_MESSAGE =
  "not found in local or root knowledge";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/**
 * Which knowledge tier answered the query.
 *
 * - `"local"` — answer came from the codebase's own `knowledge/` index.
 * - `"root"` — answer came from the global treasure root (fallback).
 * - `"none"` — neither tier covered the question.
 */
export type QueryTier = "local" | "root" | "none";

/** The structured result returned by {@link queryWithFallback}. */
export interface FallbackQueryResult {
  /** Raw LLM answer text, or `""` when `tier` is `"none"`. */
  answer: string;
  /** Which knowledge tier answered the query. */
  tier: QueryTier;
  /**
   * Human-readable, label-prefixed string ready to write to stdout.
   *
   * - `"[local] <answer>"` — answered locally.
   * - `"[root] <answer>"` — answered from the treasure root.
   * - {@link NOT_FOUND_MESSAGE} — neither tier answered.
   */
  formatted: string;
}

/** Options for {@link queryWithFallback}. */
export interface QueryFallbackOptions {
  /** The natural-language question to answer. */
  question: string;
  /** Absolute path to the local codebase wiki root (contains `knowledge/`). */
  localWikiRoot: string;
  /** Absolute path to the global treasure root (contains `knowledge/`). */
  treasureRoot: string;
  /**
   * Enable root fallback when the local query is a miss.
   * @defaultValue `true`
   */
  rootFallback?: boolean;
  /**
   * Codebase filter tags used to restrict root results.
   * Reserved for future use — not applied in the current implementation.
   * @defaultValue `[]`
   */
  rootFilter?: string[];
  /**
   * Headless prompt runner forwarded to each `runQuery` call.
   * Inject a deterministic stub in tests to avoid real Copilot SDK calls.
   */
  runPrompt?: (prompt: string) => Promise<string>;
  /**
   * Determines whether an LLM answer text constitutes a "hit".
   * Defaults to {@link isLikelyHit}. Inject in tests for determinism.
   * @example `isHit: (a) => a !== "MISS"`
   */
  isHit?: (answer: string) => boolean;
}

// ---------------------------------------------------------------------------
// isLikelyHit — exported for independent testing
// ---------------------------------------------------------------------------

const NO_COVERAGE_PATTERNS: RegExp[] = [
  /\bnot\s+found\b/i,
  /\bno\s+relevant\b/i,
  /\bdoes\s+not\s+cover\b/i,
  /\bindex\s+does\s+not\b/i,
  /\bcannot\s+(find|answer|locate)\b/i,
  /\bnot\s+in\s+the\s+index\b/i,
];

/**
 * Default hit-detection heuristic for {@link queryWithFallback}.
 *
 * @param answer - The LLM answer string to evaluate.
 * @returns `false` when the answer signals no index coverage; `true` otherwise.
 *
 * @remarks
 * Recognises two categories of "miss":
 * 1. The hard-coded `"Knowledge index not found"` sentinel emitted by
 *    {@link runQuery} when the `knowledge/index.md` file is absent.
 * 2. Common LLM phrasings for "I have no relevant information", matched
 *    case-insensitively: "not found", "does not cover", "cannot find", etc.
 *
 * Override via {@link QueryFallbackOptions.isHit} for deterministic tests.
 */
export function isLikelyHit(answer: string): boolean {
  if (answer.startsWith("Knowledge index not found")) return false;
  return !NO_COVERAGE_PATTERNS.some((re) => re.test(answer));
}

// ---------------------------------------------------------------------------
// queryWithFallback
// ---------------------------------------------------------------------------

/**
 * Run a knowledge query with local-first semantics and optional root fallback.
 *
 * @param opts - Query options including roots, prompt runner, and hit detector.
 * @returns A {@link FallbackQueryResult} with the answer, tier, and formatted label.
 *
 * @remarks
 * The function never throws on LLM errors — a failed `runQuery` call returns
 * a sentinel string that `isHit` evaluates as a miss, causing a fallback.
 *
 * @see {@link isLikelyHit} for the default hit-detection heuristic.
 * @see {@link NOT_FOUND_MESSAGE} for the returned string when both tiers miss.
 */
export async function queryWithFallback(
  opts: QueryFallbackOptions,
): Promise<FallbackQueryResult> {
  const {
    question,
    localWikiRoot,
    treasureRoot,
    rootFallback = true,
    runPrompt,
    isHit = isLikelyHit,
  } = opts;

  // --- 1. Local query ---
  const localAnswer = await runQuery({
    question,
    wikiRoot: localWikiRoot,
    runPrompt,
  });

  if (isHit(localAnswer)) {
    return {
      answer: localAnswer,
      tier: "local",
      formatted: `[local] ${localAnswer}`,
    };
  }

  // --- 2. Root fallback (if enabled) ---
  if (!rootFallback) {
    return {
      answer: localAnswer,
      tier: "local",
      formatted: `[local] ${localAnswer}`,
    };
  }

  const rootAnswer = await runQuery({
    question,
    wikiRoot: treasureRoot,
    runPrompt,
  });

  if (isHit(rootAnswer)) {
    return {
      answer: rootAnswer,
      tier: "root",
      formatted: `[root] ${rootAnswer}`,
    };
  }

  // --- 3. Both miss ---
  return {
    answer: "",
    tier: "none",
    formatted: NOT_FOUND_MESSAGE,
  };
}
