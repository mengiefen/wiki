import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { resolveWikiRoot } from "../lib/wiki-root.js";
import { addProvenance } from "../lib/provenance.js";

export interface RunIngestOptions {
  sourcePath: string;
  wikiRoot: string;
  now?: Date;
}

/**
 * Import an external markdown (or plain-text) file into the wiki inbox.
 *
 * The file is copied into `.llm-wiki/inbox/<original-name>`, and a
 * `sources:` provenance frontmatter block is added at the top so the next
 * `compile` run can attribute extracted facts back to the original file.
 *
 * Returns the absolute destination path.
 */
export function runIngest(options: RunIngestOptions): string {
  const sourcePath = resolve(options.sourcePath);
  if (!existsSync(sourcePath)) {
    throw new Error(`Source not found: ${sourcePath}`);
  }
  const stat = statSync(sourcePath);
  if (!stat.isFile()) {
    throw new Error(`Not a file: ${sourcePath}`);
  }

  const inboxDir = join(options.wikiRoot, "inbox");
  mkdirSync(inboxDir, { recursive: true });

  const baseName = basename(sourcePath);
  const ext = extname(baseName).toLowerCase();
  const isText = ext === ".md" || ext === ".txt" || ext === "";

  const destPath = join(inboxDir, baseName);

  if (isText) {
    const raw = readFileSync(sourcePath, "utf8");
    const stamped = addProvenance(raw, [`external:${sourcePath}`]);
    writeFileSync(destPath, stamped, "utf8");
  } else {
    // Non-text — copy untouched. compile won't process it as a daily log.
    copyFileSync(sourcePath, destPath);
  }
  return destPath;
}

export function main(): void {
  const wikiRoot = resolveWikiRoot(import.meta.url);
  const sourcePath = process.argv[2];
  if (!sourcePath) {
    process.stderr.write("Usage: node ingest.js <path-to-file>\n");
    process.exitCode = 1;
    return;
  }
  const dest = runIngest({ sourcePath, wikiRoot });
  process.stdout.write(`Ingested -> ${dest}\n`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
