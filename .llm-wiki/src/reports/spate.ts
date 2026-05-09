import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { lintKnowledgeDir, type KnowledgeLintError } from "../lint/knowledge-lint.js";

export interface SpateReport {
  date: string;
  totalKnowledgeEntries: number;
  byType: Record<string, number>;
  byLifecycle: Record<string, number>;
  /** Slugs of files written under `_dryrun/<date>/` today. */
  promotedToday: string[];
  /** Number of dry-run candidate files written today (regardless of promotion). */
  dryRunToday: number;
  lintViolations: KnowledgeLintError[];
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Build a SPATE (Session Progress And Type Evidence) report for a given date.
 *
 * Reads:
 *   - `knowledge/` for entry counts, type/lifecycle breakdown, lint violations.
 *   - `_dryrun/<YYYY-MM-DD>/` for candidate files written today.
 *
 * No LLM call. Pure file-system reads.
 */
export async function buildSpateReport(
  wikiRoot: string,
  now: Date,
): Promise<SpateReport> {
  const date = now.toISOString().slice(0, 10);

  const [entries, dryRunSlugs, lintViolations] = await Promise.all([
    scanKnowledge(wikiRoot),
    scanDryRun(wikiRoot, date),
    lintKnowledgeDir(wikiRoot),
  ]);

  const byType: Record<string, number> = {
    concept: 0,
    decision: 0,
    pattern: 0,
    pitfall: 0,
  };
  const byLifecycle: Record<string, number> = {
    draft: 0,
    active: 0,
    archived: 0,
  };

  for (const e of entries) {
    if (e.type) byType[e.type] = (byType[e.type] ?? 0) + 1;
    if (e.lifecycle) byLifecycle[e.lifecycle] = (byLifecycle[e.lifecycle] ?? 0) + 1;
  }

  return {
    date,
    totalKnowledgeEntries: entries.length,
    byType,
    byLifecycle,
    promotedToday: dryRunSlugs,
    dryRunToday: dryRunSlugs.length,
    lintViolations,
  };
}

/**
 * Render a `SpateReport` as a human-readable markdown string.
 */
export function renderSpateReport(report: SpateReport): string {
  const lines: string[] = [
    `# SPATE report — ${report.date}`,
    "",
    "## Summary",
    "",
    `| Metric | Count |`,
    `|---|---|`,
    `| Knowledge entries | ${report.totalKnowledgeEntries} |`,
    `| Promoted today (dry-run files) | ${report.promotedToday.length} |`,
    `| Lint violations | ${report.lintViolations.length} |`,
    "",
    "## Knowledge by type",
    "",
  ];

  for (const [type, count] of Object.entries(report.byType)) {
    lines.push(`- **${type}**: ${count}`);
  }

  lines.push("", "## Knowledge by lifecycle", "");
  for (const [lc, count] of Object.entries(report.byLifecycle)) {
    lines.push(`- **${lc}**: ${count}`);
  }

  if (report.promotedToday.length > 0) {
    lines.push("", "## Promoted today", "");
    for (const slug of report.promotedToday) {
      lines.push(`- \`${slug}\``);
    }
  }

  if (report.lintViolations.length > 0) {
    lines.push("", "## Lint violations", "");
    for (const v of report.lintViolations) {
      const short = v.file.replace(/.*knowledge\//, "knowledge/");
      lines.push(`- \`${short}\` **[${v.rule}]** ${v.message}`);
    }
  } else {
    lines.push("", "> No lint violations. Knowledge base is clean.");
  }

  lines.push("");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

interface KnowledgeFileMeta {
  type?: string;
  lifecycle?: string;
}

async function scanKnowledge(wikiRoot: string): Promise<KnowledgeFileMeta[]> {
  const root = join(wikiRoot, "knowledge");
  if (!existsSync(root)) return [];

  const results: KnowledgeFileMeta[] = [];
  for await (const filePath of walk(root)) {
    const base = filePath.split("/").pop() ?? "";
    if (!base.endsWith(".md") || base.startsWith(".")) continue;
    try {
      const content = await readFile(filePath, "utf8");
      const fm = parseFrontmatter(content);
      results.push({ type: fm["type"], lifecycle: fm["lifecycle"] });
    } catch {
      // skip unreadable
    }
  }
  return results;
}

async function scanDryRun(wikiRoot: string, date: string): Promise<string[]> {
  const dir = join(wikiRoot, "_dryrun", date);
  if (!existsSync(dir)) return [];
  try {
    const entries = await readdir(dir);
    return entries
      .filter((e) => e.endsWith(".md"))
      .map((e) => e.replace(/\.md$/, ""));
  } catch {
    return [];
  }
}

function parseFrontmatter(content: string): Record<string, string> {
  const lines = content.split("\n");
  if (lines[0] !== "---") return {};
  const endIdx = lines.indexOf("---", 1);
  if (endIdx === -1) return {};
  const result: Record<string, string> = {};
  for (const line of lines.slice(1, endIdx)) {
    const m = /^([a-zA-Z][a-zA-Z0-9_]*): (.+)$/.exec(line);
    if (m) result[m[1]] = m[2].trim();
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
  for (const name of entries) {
    if (name.startsWith(".")) continue;
    const full = join(dir, name);
    const { stat } = await import("node:fs/promises");
    let s;
    try {
      s = await stat(full);
    } catch {
      continue;
    }
    if (s.isDirectory()) yield* walk(full);
    else yield full;
  }
}
