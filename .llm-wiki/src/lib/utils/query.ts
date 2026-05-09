/**
 * query — FTS5 query sanitization utilities for wiki knowledge search.
 *
 * Ported and adapted from context-mode (mksglu/context-mode src/store.ts).
 * These helpers clean user queries before passing them to SQLite FTS5 or any
 * BM25-based search index:
 * - Strip FTS5 special chars that would cause syntax errors
 * - Remove stopwords that dilute relevance scoring
 * - Deduplicate tokens (FTS5 lowercases both sides, so "Error OR error" is wasted)
 *
 * Also used when building multi-index search queries in multi-index.ts.
 */

// ─────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────

/**
 * Common English stopwords plus changelog/code-review terms that appear so
 * frequently in a technical wiki that they dilute BM25 relevance scores.
 */
export const STOPWORDS = new Set([
  "the", "and", "for", "are", "but", "not", "you", "all", "can", "had",
  "her", "was", "one", "our", "out", "has", "his", "how", "its", "may",
  "new", "now", "old", "see", "way", "who", "did", "get", "got", "let",
  "say", "she", "too", "use", "will", "with", "this", "that", "from",
  "they", "been", "have", "many", "some", "them", "than", "each", "make",
  "like", "just", "over", "such", "take", "into", "year", "your", "good",
  "could", "would", "about", "which", "their", "there", "other", "after",
  "should", "through", "also", "more", "most", "only", "very", "when",
  "what", "then", "these", "those", "being", "does", "done", "both",
  "same", "still", "while", "where", "here", "were", "much",
  // Common in code/changelogs
  "update", "updates", "updated", "deps", "dev", "tests", "test",
  "add", "added", "fix", "fixed", "run", "running", "using",
]);

// ─────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────

/**
 * Remove case-insensitive duplicate tokens while preserving the first
 * occurrence's original casing. FTS5's unicode61 tokenizer lowercases on
 * both sides, so `"Error" OR "error"` produces no extra recall — just
 * redundant index lookups.
 *
 * @param tokens - Array of string tokens.
 * @returns Deduplicated array (first occurrence wins).
 */
export function dedupeTokens(tokens: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tokens) {
    const key = t.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(t);
    }
  }
  return out;
}

// ─────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────

/**
 * Sanitize a free-text query string for use with SQLite FTS5 (porter tokenizer).
 *
 * Steps:
 * 1. Strip FTS5 special characters (`"`, `'`, `(`, `)`, `{`, `}`, `[`, `]`, `*`, `:`, `^`, `~`)
 * 2. Split into tokens on whitespace
 * 3. Remove FTS5 operator tokens (AND, OR, NOT, NEAR)
 * 4. Deduplicate (case-insensitive)
 * 5. Remove stopwords (falls back to unfiltered if ALL terms are stopwords)
 * 6. Quote each token and join with AND or OR
 *
 * Returns `'""'` for empty or all-stopword-only inputs so callers get a safe
 * no-op query rather than a syntax error.
 *
 * @param query - Raw user query string.
 * @param mode  - "AND" (default) for narrower results, "OR" for broader.
 */
export function sanitizeQuery(query: string, mode: "AND" | "OR" = "AND"): string {
  const words = dedupeTokens(
    query
      .replace(/['"(){}[\]*:^~]/g, " ")
      .split(/\s+/)
      .filter(
        (w) =>
          w.length > 0 &&
          !["AND", "OR", "NOT", "NEAR"].includes(w.toUpperCase()),
      ),
  );

  if (words.length === 0) return '""';

  const meaningful = words.filter((w) => !STOPWORDS.has(w.toLowerCase()));
  const final = meaningful.length > 0 ? meaningful : words;

  return final.map((w) => `"${w}"`).join(mode === "OR" ? " OR " : " ");
}

/**
 * Sanitize a query for SQLite FTS5 with trigram tokenizer (no stemming).
 *
 * Requires at least 3-character tokens. Useful for exact substring search
 * (e.g., class names, function names, error codes) where porter stemming
 * would distort results.
 *
 * Returns `""` (empty string) if no valid tokens remain.
 *
 * @param query - Raw user query string.
 * @param mode  - "AND" (default) for narrower results, "OR" for broader.
 */
export function sanitizeTrigramQuery(query: string, mode: "AND" | "OR" = "AND"): string {
  const cleaned = query.replace(/["'(){}[\]*:^~]/g, "").trim();
  if (cleaned.length < 3) return "";
  const words = dedupeTokens(
    cleaned.split(/\s+/).filter((w) => w.length >= 3),
  );
  if (words.length === 0) return "";

  const meaningful = words.filter((w) => !STOPWORDS.has(w.toLowerCase()));
  const final = meaningful.length > 0 ? meaningful : words;

  return final.map((w) => `"${w}"`).join(mode === "OR" ? " OR " : " ");
}
