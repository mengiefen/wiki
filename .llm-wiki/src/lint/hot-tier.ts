import { existsSync } from "node:fs";
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface HotTierResult {
  hotBefore: number;
  demoted: string[];
}

export interface HotTierOptions {
  maxHot: number;
}

/**
 * Keep the hot tier bounded by demoting the oldest `tier: hot` files to warm.
 *
 * Oldest is determined by filesystem modification time. Files without a
 * top-level `tier: hot` frontmatter field are ignored.
 */
export async function manageHotTier(
  wikiRoot: string,
  options: HotTierOptions,
): Promise<HotTierResult> {
  if (!Number.isInteger(options.maxHot) || options.maxHot < 0) {
    throw new Error("maxHot must be a non-negative integer");
  }

  const root = join(wikiRoot, "knowledge");
  if (!existsSync(root)) return { hotBefore: 0, demoted: [] };

  const hot: Array<{ path: string; mtimeMs: number; content: string }> = [];
  for await (const filePath of walk(root)) {
    const base = filePath.split("/").pop() ?? "";
    if (!base.endsWith(".md") || base.startsWith(".")) continue;
    try {
      const content = await readFile(filePath, "utf8");
      if (!/^tier: hot$/m.test(frontmatter(content))) continue;
      const s = await stat(filePath);
      hot.push({ path: filePath, mtimeMs: s.mtimeMs, content });
    } catch {
      // skip unreadable files
    }
  }

  hot.sort((a, b) => a.mtimeMs - b.mtimeMs || a.path.localeCompare(b.path));
  const toDemote = hot.slice(0, Math.max(0, hot.length - options.maxHot));
  const demoted: string[] = [];

  for (const item of toDemote) {
    const updated = item.content.replace(/^tier: hot$/m, "tier: warm");
    await writeFile(item.path, updated, "utf8");
    demoted.push(item.path);
  }

  return { hotBefore: hot.length, demoted };
}

function frontmatter(content: string): string {
  const lines = content.split("\n");
  if (lines[0] !== "---") return "";
  const endIdx = lines.indexOf("---", 1);
  if (endIdx === -1) return "";
  return lines.slice(1, endIdx).join("\n");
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
