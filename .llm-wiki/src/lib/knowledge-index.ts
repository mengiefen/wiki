import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";

export interface KnowledgeEntry {
  /** Absolute path to the markdown file. */
  path: string;
  /** Path relative to `<wikiRoot>/knowledge/`. */
  relPath: string;
  /** Aliases declared in frontmatter (`aliases: [...]`). Always lowercase. */
  aliases: string[];
}

/** Slug-keyed map; slug = filename without `.md`, lowercase. */
export type KnowledgeIndex = Map<string, KnowledgeEntry>;

/**
 * Recursively scan `<wikiRoot>/knowledge/` for `.md` files and build a slug
 * → entry map. Frontmatter `aliases:` (YAML list) is harvested with a tiny
 * tolerant parser — no `js-yaml` dependency needed for our flat schema.
 */
export async function buildKnowledgeIndex(wikiRoot: string): Promise<KnowledgeIndex> {
  const root = join(wikiRoot, "knowledge");
  const out: KnowledgeIndex = new Map();
  if (!existsSync(root)) return out;

  for await (const file of walk(root)) {
    const base = file.split("/").pop() ?? "";
    if (!base.endsWith(".md") || base.startsWith(".")) continue;
    const slug = base.slice(0, -".md".length).toLowerCase();
    const aliases = await readAliases(file);
    out.set(slug, {
      path: file,
      relPath: relative(root, file),
      aliases: aliases.map((a) => a.toLowerCase()),
    });
  }
  return out;
}

async function* walk(dir: string): AsyncGenerator<string> {
  let entries: string[] = [];
  try {
    entries = await readdir(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (name.startsWith(".")) continue;
    const full = join(dir, name);
    const stat = await safeStat(full);
    if (!stat) continue;
    if (stat.isDirectory()) {
      yield* walk(full);
    } else if (stat.isFile()) {
      yield full;
    }
  }
}

async function safeStat(path: string): Promise<{ isDirectory(): boolean; isFile(): boolean } | null> {
  const { stat } = await import("node:fs/promises");
  try {
    return await stat(path);
  } catch {
    return null;
  }
}

const ALIASES_LINE = /^aliases:\s*\[([^\]]*)\]\s*$/m;

async function readAliases(file: string): Promise<string[]> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch {
    return [];
  }
  if (!raw.startsWith("---")) return [];
  const end = raw.indexOf("\n---", 3);
  if (end === -1) return [];
  const fm = raw.slice(0, end);
  const m = ALIASES_LINE.exec(fm);
  if (!m) return [];
  return m[1]
    .split(",")
    .map((s) => s.trim().replace(/^["']|["']$/g, ""))
    .filter((s) => s.length > 0);
}

export interface Wikilink {
  target: string;
  alias: string | undefined;
  raw: string;
}

const WIKILINK_RE = /\[\[([^\]\n]+?)\]\]/g;

/**
 * Extract `[[target]]` and `[[target|alias]]` references from arbitrary text.
 * Whitespace around the target / alias is trimmed; everything else is
 * preserved verbatim in `raw` for diagnostics.
 */
export function extractWikilinks(text: string): Wikilink[] {
  const out: Wikilink[] = [];
  for (const m of text.matchAll(WIKILINK_RE)) {
    const inner = m[1];
    const pipe = inner.indexOf("|");
    const target = (pipe === -1 ? inner : inner.slice(0, pipe)).trim();
    const alias = pipe === -1 ? undefined : inner.slice(pipe + 1).trim();
    out.push({ target, alias, raw: m[0] });
  }
  return out;
}
