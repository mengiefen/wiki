import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveWikiRoot } from "../lib/wiki-root.js";

export interface RunLearnOptions {
  area: string;
  text: string;
  wikiRoot: string;
  now?: Date;
}

/**
 * Convert an arbitrary area label into a safe, lowercase, hyphenated slug
 * suitable for a filename. Falls back to "general" when nothing usable
 * remains.
 */
export function slugifyArea(area: string): string {
  const slug = area
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "general";
}

function isoDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

const FRONTMATTER_RE = /^---\n([\s\S]*?)\n---\n?/;

/**
 * Append a single validated learning to `knowledge/learned/<area>.md`.
 *
 * Implements the PRD §10.5 P0 "LEARNED.md / TELOS" pattern from
 * danielmiessler/PAI: a per-area, append-only quick-capture file with ISO
 * dates. Simpler than the full concept-article format — perfect for
 * recording validated insights mid-session without invoking the compiler.
 *
 * Behaviour:
 *   - File is created on first call with a minimal frontmatter block
 *     (title, area, tags, created, updated) and an `## Entries` heading.
 *   - Subsequent calls append `- YYYY-MM-DD — <text>` and refresh the
 *     `updated:` frontmatter field.
 *   - The file is intentionally **not** considered a "knowledge article" by
 *     the linter (it lives outside `concepts/`, `connections/`, `qa/`).
 *
 * @returns absolute destination path
 */
export function runLearn(options: RunLearnOptions): string {
  const text = options.text.trim();
  if (!text) {
    throw new Error("learning text must not be empty");
  }
  const area = slugifyArea(options.area);
  const now = options.now ?? new Date();
  const today = isoDate(now);

  const dir = join(options.wikiRoot, "knowledge", "learned");
  mkdirSync(dir, { recursive: true });
  const dest = join(dir, `${area}.md`);

  const entry = `- ${today} — ${text}`;

  if (!existsSync(dest)) {
    const initial = [
      "---",
      `title: "Learned — ${area}"`,
      `area: ${area}`,
      "tags: [learned, telos]",
      `created: ${today}`,
      `updated: ${today}`,
      "---",
      "",
      `# Learned — ${area}`,
      "",
      "Append-only validated learnings. Newest entries are added at the",
      "bottom; existing lines are never rewritten.",
      "",
      "## Entries",
      "",
      entry,
      "",
    ].join("\n");
    writeFileSync(dest, initial, "utf8");
    return dest;
  }

  const existing = readFileSync(dest, "utf8");
  const fmMatch = existing.match(FRONTMATTER_RE);
  let updated = existing;
  if (fmMatch) {
    const block = fmMatch[1]!;
    const newBlock = /^updated:/m.test(block)
      ? block.replace(/^updated:.*$/m, `updated: ${today}`)
      : `${block}\nupdated: ${today}`;
    updated = updated.replace(FRONTMATTER_RE, `---\n${newBlock}\n---\n`);
  }

  // Ensure the file ends with a newline before appending the new bullet.
  if (!updated.endsWith("\n")) updated += "\n";
  updated += `${entry}\n`;
  writeFileSync(dest, updated, "utf8");
  return dest;
}

export function main(): void {
  const wikiRoot = resolveWikiRoot(import.meta.url);
  const area = process.argv[2];
  const text = process.argv.slice(3).join(" ");
  if (!area || !text) {
    process.stderr.write('Usage: node learn.js <area> "<learning text>"\n');
    process.exitCode = 1;
    return;
  }
  const dest = runLearn({ area, text, wikiRoot });
  process.stdout.write(`Learned -> ${dest}\n`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
