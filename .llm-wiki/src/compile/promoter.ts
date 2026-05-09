import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildKnowledgeIndex, type KnowledgeIndex } from "../lib/knowledge-index.js";
import { validateCitations } from "../lint/citations.js";

export interface PromotedEntry {
  /** Absolute path to the written knowledge file. */
  knowledgePath: string;
  /** Slug derived from the candidate PID: `aha-<pid>`. */
  slug: string;
  /** `"decision"` for `decision_verb` signal; `"concept"` for all others. */
  type: "decision" | "concept";
}

const PROMOTE_MODES = new Set(["fix", "feature"]);
const SAFE_ID = /^[A-Za-z0-9_-]+$/;

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Promote a single dry-run file to the knowledge base if it meets all
 * promotion criteria:
 *   1. Mode is `fix` or `feature`.
 *   2. No broken `[[wikilinks]]` in the evidence (after auto-link insertion).
 *
 * Returns the promoted entry, or `null` when the file is not eligible.
 */
export async function promoteDryRunFile(
  wikiRoot: string,
  dryRunPath: string,
  index?: KnowledgeIndex,
): Promise<PromotedEntry | null> {
  const content = await readFile(dryRunPath, "utf8");
  const fm = parseFrontmatter(content);
  if (!fm) return null;

  const mode = fm["mode"] ?? "";
  if (!PROMOTE_MODES.has(mode)) return null;

  const pid = fm["pid"] ?? "";
  if (!pid || !SAFE_ID.test(pid)) return null;

  const signal = fm["signal"] ?? "";
  const type: "decision" | "concept" = signal === "decision_verb" ? "decision" : "concept";
  const slug = `aha-${pid}`;

  const { evidence, autoLinks } = parseBody(content);

  // Build final body with auto-links substituted so citation validation is exact.
  const linkedEvidence = applyWikilinks(evidence, autoLinks);

  // Load index lazily when not provided (allows callers to share a pre-built index).
  const ki = index ?? (await buildKnowledgeIndex(wikiRoot));

  const errors = validateCitations(linkedEvidence, ki);
  if (errors.length > 0) return null;

  const subdir = type === "decision" ? "decisions" : "concepts";
  const outDir = join(wikiRoot, "knowledge", subdir);
  await mkdir(outDir, { recursive: true });
  const knowledgePath = join(outDir, `${slug}.md`);

  const fileContent = buildKnowledgeFile(fm, linkedEvidence, type);
  await writeFile(knowledgePath, fileContent, "utf8");

  return { knowledgePath, slug, type };
}

/**
 * Promote all eligible dry-run files for a specific session and date.
 *
 * Skips files that are not for `sessionId` or that fail promotion criteria.
 */
export async function promoteSession(
  wikiRoot: string,
  sessionId: string,
  date: string,
): Promise<PromotedEntry[]> {
  const dir = join(wikiRoot, "_dryrun", date);
  if (!existsSync(dir)) return [];

  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return [];
  }

  const prefix = `aha-${sessionId}-`;
  const eligible = entries
    .filter((e) => e.startsWith(prefix) && e.endsWith(".md"))
    .map((e) => join(dir, e));

  if (eligible.length === 0) return [];

  const index = await buildKnowledgeIndex(wikiRoot);
  const results: PromotedEntry[] = [];

  for (const filePath of eligible) {
    const r = await promoteDryRunFile(wikiRoot, filePath, index);
    if (r) results.push(r);
  }
  return results;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Parse the YAML-like frontmatter block (`---…---`) into a flat string map.
 * Only handles simple `key: value` lines — no nested YAML needed here.
 */
function parseFrontmatter(content: string): Record<string, string> | null {
  const lines = content.split("\n");
  if (lines[0] !== "---") return null;
  const endIdx = lines.indexOf("---", 1);
  if (endIdx === -1) return null;
  const result: Record<string, string> = {};
  for (const line of lines.slice(1, endIdx)) {
    const m = /^([a-zA-Z][a-zA-Z0-9_]*): (.+)$/.exec(line);
    if (m) result[m[1]] = m[2].trim();
  }
  return result;
}

/**
 * Extract the evidence text (body between the `> Mode:` line and the
 * `## Suggested links` section) and the list of `action: auto` link targets
 * from the `## Suggested links` section.
 */
function parseBody(content: string): { evidence: string; autoLinks: string[] } {
  // Strip frontmatter
  const afterFm = content.replace(/^---\n[\s\S]*?\n---\n/, "");

  // Extract auto links from the Suggested links section
  const autoLinks: string[] = [];
  const linkSectionMatch = afterFm.match(/## Suggested links\n\n([\s\S]*?)(?:\n##|$)/);
  if (linkSectionMatch) {
    for (const line of linkSectionMatch[1].split("\n")) {
      const m = /\[\[([^\]]+)\]\].*action: auto/.exec(line);
      if (m) autoLinks.push(m[1]);
    }
  }

  // Extract evidence: text between the `> Mode:…` line and `## Suggested links` (or EOF)
  const bodyMatch = afterFm.match(/^> Mode:.*\n\n([\s\S]*?)(?:\n\n## Suggested links|$)/m);
  const evidence = bodyMatch ? bodyMatch[1].trim() : "";

  return { evidence, autoLinks };
}

/**
 * Replace every occurrence of an auto-link target in the evidence text with
 * its `[[wikilink]]` form. Uses the same word-boundary rule as the linker
 * (`-` is treated as part of a word).
 */
function applyWikilinks(text: string, autoLinks: string[]): string {
  let result = text;
  for (const link of autoLinks) {
    const escaped = link.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const boundary = new RegExp(`(?<![a-z0-9-])${escaped}(?![a-z0-9-])`, "gi");
    result = result.replace(boundary, `[[${link}]]`);
  }
  return result;
}

/**
 * Build the complete markdown content for the promoted knowledge file.
 */
function buildKnowledgeFile(
  fm: Record<string, string>,
  linkedEvidence: string,
  type: "decision" | "concept",
): string {
  const title = deriveTitle(linkedEvidence);
  const sessionId = fm["sessionId"] ?? "unknown";
  const pid = fm["pid"] ?? "unknown";
  const evidencePid = fm["evidencePid"] ?? pid;

  const pidsBlock =
    pid !== evidencePid
      ? `pids:\n  - ${pid}\n  - ${evidencePid}`
      : `pids:\n  - ${pid}`;

  const yaml = [
    "---",
    `title: ${title}`,
    `type: ${type}`,
    "lifecycle: active",
    "scope: session",
    "tier: warm",
    "rev: 0",
    `sources:\n  - ${sessionId}`,
    pidsBlock,
    "provenance:\n  extracted: 100\n  inferred: 0\n  ambiguous: 0",
    "---",
  ].join("\n");

  return `${yaml}\n\n${linkedEvidence}\n`;
}

/**
 * Derive a human-readable title from the evidence text (first sentence,
 * max 80 chars, first letter capitalised).
 */
function deriveTitle(evidence: string): string {
  const first = evidence.split(/[.!?\n]/)[0].trim();
  const truncated = first.length > 80 ? first.slice(0, 77) + "…" : first;
  return truncated.charAt(0).toUpperCase() + truncated.slice(1);
}
