import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

export type LintRule = "provenance-drift" | "invalid-type" | "invalid-lifecycle" | "global-scope-drift";

export interface KnowledgeLintError {
  /** Absolute or relative path to the offending file. */
  file: string;
  rule: LintRule;
  message: string;
}

const VALID_TYPES = new Set(["concept", "decision", "pattern", "pitfall"]);
const VALID_LIFECYCLES = new Set(["draft", "active", "archived"]);

/** Provenance drift ceiling for articles with `scope: local` or no scope field. */
export const LOCAL_DRIFT_THRESHOLD = 0.4;  // 40%

/** Stricter provenance drift ceiling for `scope: global` promotion candidates. */
export const GLOBAL_DRIFT_THRESHOLD = 0.2; // 20%

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Lint a single knowledge file's content against P4 rules.
 *
 * Rules:
 *   - **provenance-drift**: `(inferred + ambiguous) / total > 40%` fails.
 *   - **invalid-type**: `type` must be one of concept|decision|pattern|pitfall.
 *   - **invalid-lifecycle**: `lifecycle` must be one of draft|active|archived.
 *
 * Skips provenance check when the `provenance:` block is absent (tolerated
 * for manually authored files that pre-date automated promotion).
 */
export function lintKnowledgeFile(
  filePath: string,
  content: string,
): KnowledgeLintError[] {
  const errors: KnowledgeLintError[] = [];
  const fm = parseFrontmatter(content);

  // --- taxonomy: type ---
  const type = fm["type"];
  if (!type || !VALID_TYPES.has(type)) {
    errors.push({
      file: filePath,
      rule: "invalid-type",
      message: `invalid type "${type ?? "(missing)"}"; must be one of: ${[...VALID_TYPES].join(", ")}`,
    });
  }

  // --- taxonomy: lifecycle ---
  const lifecycle = fm["lifecycle"];
  if (lifecycle && !VALID_LIFECYCLES.has(lifecycle)) {
    errors.push({
      file: filePath,
      rule: "invalid-lifecycle",
      message: `invalid lifecycle "${lifecycle}"; must be one of: ${[...VALID_LIFECYCLES].join(", ")}`,
    });
  }

  // --- provenance drift (scope-aware) ---
  if (fm["provenance.extracted"] !== undefined) {
    const extracted = parseFloat(fm["provenance.extracted"] ?? "0");
    const inferred  = parseFloat(fm["provenance.inferred"]  ?? "0");
    const ambiguous = parseFloat(fm["provenance.ambiguous"] ?? "0");
    const total = extracted + inferred + ambiguous;
    if (total > 0) {
      const drift = (inferred + ambiguous) / total;
      const pct   = Math.round(drift * 100);
      const isGlobal = fm["scope"] === "global";
      const threshold = isGlobal ? GLOBAL_DRIFT_THRESHOLD : LOCAL_DRIFT_THRESHOLD;
      const rule: LintRule = isGlobal ? "global-scope-drift" : "provenance-drift";
      if (drift > threshold) {
        errors.push({
          file: filePath,
          rule,
          message: isGlobal
            ? `provenance drift ${pct}% exceeds global-scope threshold of ${Math.round(GLOBAL_DRIFT_THRESHOLD * 100)}% (scope: global requires stricter sourcing; inferred=${inferred}, ambiguous=${ambiguous}, total=${total})`
            : `provenance drift ${pct}% exceeds threshold of ${Math.round(LOCAL_DRIFT_THRESHOLD * 100)}% (inferred=${inferred}, ambiguous=${ambiguous}, total=${total})`,
        });
      }
    }
  }

  return errors;
}

/**
 * Walk `<wikiRoot>/knowledge/` recursively and lint every `.md` file.
 * Returns all lint errors across all files. Returns `[]` when the directory
 * does not exist.
 */
export async function lintKnowledgeDir(
  wikiRoot: string,
): Promise<KnowledgeLintError[]> {
  const root = join(wikiRoot, "knowledge");
  if (!existsSync(root)) return [];

  const errors: KnowledgeLintError[] = [];
  for await (const filePath of walk(root)) {
    const base = filePath.split("/").pop() ?? "";
    if (!base.endsWith(".md") || base.startsWith(".")) continue;
    try {
      const content = await readFile(filePath, "utf8");
      errors.push(...lintKnowledgeFile(filePath, content));
    } catch {
      // skip unreadable files silently
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Tolerant frontmatter parser that also flattens one level of indented YAML
 * blocks (e.g. `provenance:\n  extracted: 100` → `{"provenance.extracted":"100"}`).
 */
function parseFrontmatter(content: string): Record<string, string> {
  const lines = content.split("\n");
  if (lines[0] !== "---") return {};
  const endIdx = lines.indexOf("---", 1);
  if (endIdx === -1) return {};

  const result: Record<string, string> = {};
  let currentBlock: string | null = null;

  for (const line of lines.slice(1, endIdx)) {
    // top-level block key (e.g. "provenance:")
    const blockMatch = /^([a-zA-Z][a-zA-Z0-9_]*):\s*$/.exec(line);
    if (blockMatch) {
      currentBlock = blockMatch[1];
      continue;
    }
    // indented sub-key under a block (e.g. "  extracted: 100")
    const indentedMatch = /^ {2}([a-zA-Z][a-zA-Z0-9_]*): (.+)$/.exec(line);
    if (indentedMatch && currentBlock) {
      result[`${currentBlock}.${indentedMatch[1]}`] = indentedMatch[2].trim();
      continue;
    }
    // simple top-level key-value (e.g. "type: concept")
    const kvMatch = /^([a-zA-Z][a-zA-Z0-9_]*): (.+)$/.exec(line);
    if (kvMatch) {
      result[kvMatch[1]] = kvMatch[2].trim();
      currentBlock = null;
    } else if (line.trim() !== "" && !line.startsWith(" ")) {
      currentBlock = null;
    }
  }
  return result;
}

async function* walk(dir: string): AsyncGenerator<string> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    let stat;
    try {
      const { stat: statFn } = await import("node:fs/promises");
      stat = await statFn(full);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      yield* walk(full);
    } else {
      yield full;
    }
  }
}
