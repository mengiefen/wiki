/**
 * Helpers for the P0 "provenance tags" mechanism: every compiled article
 * carries a `sources:` frontmatter block linking back to the daily logs (or
 * external files) that contributed to it.
 */

export interface Provenance {
  sources: string[];
}

const FRONTMATTER_RE = /^---\n([\s\S]*?)\n---\n?/;

function unique(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

interface ParsedFrontmatter {
  before: string[];
  sources: string[];
  after: string[];
}

function parseFrontmatterLines(frontmatter: string): ParsedFrontmatter {
  const lines = frontmatter.split("\n");
  const before: string[] = [];
  const after: string[] = [];
  const sources: string[] = [];

  let phase: "before" | "in-sources" | "after" = "before";
  for (const line of lines) {
    if (phase === "before" && /^sources:\s*$/.test(line)) {
      phase = "in-sources";
      continue;
    }
    if (phase === "in-sources") {
      const m = line.match(/^\s*-\s+(.+?)\s*$/);
      if (m) {
        sources.push(m[1]!);
        continue;
      }
      phase = "after";
    }
    if (phase === "before") before.push(line);
    else after.push(line);
  }

  return { before, sources, after };
}

export function parseProvenance(content: string): Provenance {
  const m = content.match(FRONTMATTER_RE);
  if (!m) return { sources: [] };
  return { sources: parseFrontmatterLines(m[1] ?? "").sources };
}

/**
 * Add or merge `sources:` entries into the markdown content's frontmatter.
 */
export function addProvenance(content: string, newSources: string[]): string {
  const match = content.match(FRONTMATTER_RE);

  if (!match) {
    return [
      "---",
      "sources:",
      ...unique(newSources).map((s) => `  - ${s}`),
      "---",
      "",
      content,
    ].join("\n");
  }

  const body = content.slice(match[0].length);
  const { before, sources, after } = parseFrontmatterLines(match[1] ?? "");
  const merged = unique([...sources, ...newSources]);

  const fmLines = [
    ...before.filter((l) => l !== ""),
    "sources:",
    ...merged.map((s) => `  - ${s}`),
    ...after.filter((l) => l !== ""),
  ];
  const rebuiltFm = fmLines.join("\n");
  return `---\n${rebuiltFm}\n---\n${body.startsWith("\n") ? body : `\n${body}`}`;
}
