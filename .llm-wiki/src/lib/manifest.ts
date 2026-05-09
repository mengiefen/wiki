import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

export type Manifest = Record<string, string>;

const MANIFEST_FILE = ".manifest.json";

function hash(input: string): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 12);
}

function walkMarkdown(root: string, dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkMarkdown(root, full, out);
    } else if (name.endsWith(".md")) {
      out.push(full);
    }
  }
}

/**
 * Compute a `{relativePath: hash}` manifest for every markdown article in
 * `wikiRoot/knowledge/`. Used by `compile.ts` to detect which articles changed
 * since the previous compilation pass (P0 — delta manifest).
 */
export function computeManifest(wikiRoot: string): Manifest {
  const knowledge = join(wikiRoot, "knowledge");
  const files: string[] = [];
  walkMarkdown(wikiRoot, knowledge, files);

  const manifest: Manifest = {};
  for (const f of files) {
    const rel = relative(wikiRoot, f).split("\\").join("/");
    manifest[rel] = hash(readFileSync(f, "utf8"));
  }
  return manifest;
}

export function loadManifest(wikiRoot: string): Manifest {
  const path = join(wikiRoot, MANIFEST_FILE);
  if (!existsSync(path)) return {};
  const raw = readFileSync(path, "utf8").trim();
  return raw ? (JSON.parse(raw) as Manifest) : {};
}

export function saveManifest(wikiRoot: string, manifest: Manifest): void {
  writeFileSync(join(wikiRoot, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

export interface ManifestDiff {
  added: string[];
  modified: string[];
  removed: string[];
}

export function diffManifest(prev: Manifest, next: Manifest): ManifestDiff {
  const added: string[] = [];
  const modified: string[] = [];
  const removed: string[] = [];

  for (const key of Object.keys(next)) {
    if (!(key in prev)) added.push(key);
    else if (prev[key] !== next[key]) modified.push(key);
  }
  for (const key of Object.keys(prev)) {
    if (!(key in next)) removed.push(key);
  }
  return { added: added.sort(), modified: modified.sort(), removed: removed.sort() };
}
