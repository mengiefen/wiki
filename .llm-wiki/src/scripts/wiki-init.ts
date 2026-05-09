/**
 * src/scripts/wiki-init.ts
 *
 * Scaffolds a local `.llm-wiki/` wiki root or the global treasure root.
 *
 * Usage (CLI):
 *   node dist/scripts/wiki-init.js           # scaffold .llm-wiki/ in cwd
 *   node dist/scripts/wiki-init.js --root    # scaffold ~/uV/treasure/
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ok, warn } from "../cli/ui.js";
import {
  resolveTreasureRoot,
  scaffoldTreasureRoot,
  treasureRootValid,
} from "../lib/treasure-root.js";

// ---------------------------------------------------------------------------
// Constants — exported so tests can assert against the canonical lists
// ---------------------------------------------------------------------------

/** `knowledge/` subdirectories created by {@link initLocal}. */
export const LOCAL_KNOWLEDGE_SUBDIRS = [
  "concepts",
  "decisions",
  "patterns",
  "pitfalls",
  "learned",
  "connections",
  "qa",
] as const;

/** Top-level directories (besides `knowledge/`) created by {@link initLocal}. */
export const LOCAL_EXTRA_DIRS = ["inbox", "daily"] as const;

// ---------------------------------------------------------------------------
// Return types
// ---------------------------------------------------------------------------

/** Return value of {@link initLocal}. */
export interface InitLocalResult {
  /** The wiki root that was scaffolded (the `.llm-wiki/` directory). */
  wikiRoot: string;
  /** Directories that did not exist and were newly created. */
  dirsCreated: string[];
  /** `true` when `wiki.config.json` was written for the first time. */
  configCreated: boolean;
}

/** Return value of {@link initRoot}. */
export interface InitRootResult {
  /** The treasure root that was scaffolded. */
  treasureRoot: string;
  /** Directories that did not exist and were newly created. */
  dirsCreated: string[];
  /** `true` when `knowledge/index.md` was written for the first time. */
  indexCreated: boolean;
}

// ---------------------------------------------------------------------------
// initLocal
// ---------------------------------------------------------------------------

/**
 * Scaffold a local wiki root at `wikiRoot`.
 *
 * @param wikiRoot - Absolute path of the `.llm-wiki/` directory to initialise.
 * @param opts.treasureRoot - Path stored in the generated `wiki.config.json`.
 *   Defaults to {@link resolveTreasureRoot}.
 * @returns An {@link InitLocalResult} describing what was created.
 *
 * @remarks
 * Creates the full `knowledge/` subdirectory tree, `inbox/`, `daily/`,
 * stub index files, and a `wiki.config.json` referencing the treasure root.
 * Idempotent — existing directories and files are left untouched.
 */
export function initLocal(
  wikiRoot: string,
  opts: { treasureRoot?: string } = {},
): InitLocalResult {
  const dirsCreated: string[] = [];

  function ensureDir(path: string): void {
    if (!existsSync(path)) {
      mkdirSync(path, { recursive: true });
      dirsCreated.push(path);
    }
  }

  // knowledge/ subdirectories
  for (const sub of LOCAL_KNOWLEDGE_SUBDIRS) {
    ensureDir(join(wikiRoot, "knowledge", sub));
  }

  // extra top-level directories
  for (const dir of LOCAL_EXTRA_DIRS) {
    ensureDir(join(wikiRoot, dir));
  }

  // stub files (only created if they do not exist)
  writeStub(join(wikiRoot, "knowledge", "index.md"), knowledgeIndexStub());
  writeStub(join(wikiRoot, "knowledge", "hot.md"), hotStub());
  writeStub(join(wikiRoot, "knowledge", "log.md"), logStub());

  // wiki.config.json
  const configPath = join(wikiRoot, "wiki.config.json");
  const configCreated = !existsSync(configPath);
  if (configCreated) {
    const treasureRoot =
      opts.treasureRoot ?? resolveTreasureRoot();
    const config = buildLocalConfig(treasureRoot);
    writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", "utf8");
  }

  return { wikiRoot, dirsCreated, configCreated };
}

// ---------------------------------------------------------------------------
// initRoot
// ---------------------------------------------------------------------------

/**
 * Scaffold the global treasure root at `treasureRoot`.
 *
 * @param treasureRoot - Absolute path to the treasure root directory.
 * @returns An {@link InitRootResult} describing what was created.
 *
 * @remarks
 * Delegates directory creation and the `knowledge/index.md` stub to
 * {@link scaffoldTreasureRoot}. Idempotent — never overwrites existing files.
 */
export function initRoot(treasureRoot: string): InitRootResult {
  const dirsCreated: string[] = [];

  const subdirs = [
    "",
    "knowledge",
    "knowledge/concepts",
    "knowledge/decisions",
    "knowledge/patterns",
    "knowledge/pitfalls",
    "knowledge/learned",
  ];

  for (const sub of subdirs) {
    const dir = sub ? join(treasureRoot, sub) : treasureRoot;
    if (!existsSync(dir)) {
      dirsCreated.push(dir);
    }
  }

  const indexPath = join(treasureRoot, "knowledge", "index.md");
  const indexCreated = !existsSync(indexPath);

  scaffoldTreasureRoot(treasureRoot);

  return { treasureRoot, dirsCreated, indexCreated };
}

// ---------------------------------------------------------------------------
// CLI entry point
// ---------------------------------------------------------------------------

export function main(): void {
  const args = process.argv.slice(2);
  const isRoot = args.includes("--root");

  if (isRoot) {
    const treasureRoot = resolveTreasureRoot();
    const alreadyValid = treasureRootValid(treasureRoot);
    const result = initRoot(treasureRoot);

    if (alreadyValid) {
      process.stdout.write(
        warn(`treasure root already exists — refreshed: ${treasureRoot}`) + "\n",
      );
    } else {
      process.stdout.write(
        ok(`treasure root initialised: ${treasureRoot}`) + "\n",
      );
    }
    if (result.dirsCreated.length > 0) {
      process.stdout.write(
        `  created ${result.dirsCreated.length} director${result.dirsCreated.length === 1 ? "y" : "ies"}\n`,
      );
    }
  } else {
    const wikiRoot = join(process.cwd(), ".llm-wiki");
    const alreadyExisted = existsSync(wikiRoot);
    const result = initLocal(wikiRoot);

    if (alreadyExisted) {
      process.stdout.write(
        warn(`wiki root already exists — refreshed: ${wikiRoot}`) + "\n",
      );
    } else {
      process.stdout.write(ok(`wiki root initialised: ${wikiRoot}`) + "\n");
    }
    if (result.dirsCreated.length > 0) {
      process.stdout.write(
        `  created ${result.dirsCreated.length} director${result.dirsCreated.length === 1 ? "y" : "ies"}\n`,
      );
    }
    if (result.configCreated) {
      process.stdout.write(`  wrote wiki.config.json\n`);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

/** Write content to path only when the file does not already exist. */
function writeStub(path: string, content: string): void {
  if (!existsSync(path)) {
    writeFileSync(path, content, "utf8");
  }
}

function knowledgeIndexStub(): string {
  return [
    "# Knowledge Index",
    "",
    "> Local knowledge for this codebase. Articles live under `concepts/`,",
    "> `decisions/`, `patterns/`, `pitfalls/`, and `learned/`.",
    "",
    "## concepts",
    "",
    "## decisions",
    "",
    "## patterns",
    "",
    "## pitfalls",
    "",
    "## learned",
    "",
  ].join("\n");
}

function hotStub(): string {
  return [
    "# Hot Articles",
    "",
    "> Articles currently in the hot tier (recently accessed / promoted).",
    "",
  ].join("\n");
}

function logStub(): string {
  return [
    "# Knowledge Log",
    "",
    "> Chronological record of knowledge events (promotions, demotions, edits).",
    "",
  ].join("\n");
}

function buildLocalConfig(treasureRoot: string): object {
  return {
    flush: { onSessionEnd: true, watermarkToolCount: null },
    linker: { strategies: ["alias", "co-occurrence"] },
    confirm: { modelStrategy: "fixed", model: "gpt-4.1" },
    diagnostics: { sink: "stderr" },
    root: {
      path: treasureRoot,
      fallback: true,
    },
    query: {
      rootFallback: true,
      rootFilter: [],
    },
  };
}
