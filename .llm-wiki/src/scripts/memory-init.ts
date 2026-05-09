/**
 * src/scripts/memory-init.ts
 *
 * Initialises the Agent Memory layer for a project.
 *
 * - Walks up from cwd to find the git root (or uses cwd as fallback).
 * - Writes a `.harness` identity JSON file at the project root.
 * - Creates `.llm-wiki/agents/memory.db` (runs schema init).
 * - Patches `.gitignore` to exclude the DB and identity file.
 *
 * Usage:
 *   node dist/scripts/memory-init.js [--project-name "My App"]
 *   npm run memory:init
 *
 * Idempotent — safe to run multiple times.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { ok, warn } from "../cli/ui.js";
import { AgentMemoryDB } from "../agents/memory-db.js";
import { hasSqlite } from "../lib/utils/sqlite-loader.js";
import type { MemoryConfig } from "../agents/types.js";

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const HARNESS_FILENAME = ".harness";
const MEMORY_DB_RELATIVE = ".llm-wiki/agents/memory.db";

const GITIGNORE_ENTRIES = [
  "# Agent Memory (llm-wiki)",
  ".harness",
  ".llm-wiki/agents/memory.db",
  ".llm-wiki/agents/memory.db-shm",
  ".llm-wiki/agents/memory.db-wal",
];

// ─────────────────────────────────────────────────────────────────────────────
// Exported helpers (used by tests and other scripts)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Walk up from `startDir` to find the git repository root.
 * Returns `startDir` itself when no `.git` directory is found.
 *
 * @param startDir - Absolute path to begin searching from.
 * @returns Absolute path of the project root.
 */
export function findProjectRoot(startDir: string): string {
  let current = resolve(startDir);
  for (let i = 0; i < 10; i++) {
    if (existsSync(join(current, ".git"))) return current;
    const parent = dirname(current);
    if (parent === current) break; // filesystem root
    current = parent;
  }
  return resolve(startDir);
}

/**
 * Reads and parses the `.harness` config file from the given project root.
 * Returns `null` when no `.harness` file is found.
 *
 * @param projectRoot - Absolute path to the project root.
 * @returns Parsed MemoryConfig, or null if the file is absent.
 */
export function readHarnessConfig(projectRoot: string): MemoryConfig | null {
  const harnessPath = join(projectRoot, HARNESS_FILENAME);
  if (!existsSync(harnessPath)) return null;
  try {
    return JSON.parse(readFileSync(harnessPath, "utf8")) as MemoryConfig;
  } catch {
    return null;
  }
}

/**
 * Resolves the absolute path to the memory database for the given project root.
 *
 * @param projectRoot - Absolute path to the project root.
 * @returns Absolute path to the SQLite database file.
 */
export function resolveDbPath(projectRoot: string): string {
  return join(projectRoot, MEMORY_DB_RELATIVE);
}

// ─────────────────────────────────────────────────────────────────────────────
// initMemory
// ─────────────────────────────────────────────────────────────────────────────

export interface InitMemoryResult {
  projectRoot: string;
  projectId: string;
  dbPath: string;
  harnessCreated: boolean;
  dbCreated: boolean;
  gitignorePatched: boolean;
}

/**
 * Initialises agent memory for the given project root.
 *
 * @param projectRoot  - Absolute path to the project root.
 * @param projectName  - Optional human-readable project name (defaults to dir basename).
 * @returns Result describing what was created or skipped.
 */
export function initMemory(
  projectRoot: string,
  projectName?: string,
): InitMemoryResult {
  const projectId = basename(projectRoot);
  const harnessPath = join(projectRoot, HARNESS_FILENAME);
  const dbPath = resolveDbPath(projectRoot);

  // ── .harness file ──────────────────────────────────────────────────────────
  const harnessCreated = !existsSync(harnessPath);
  if (harnessCreated) {
    const config: MemoryConfig = {
      project_id: projectId,
      project_name: projectName ?? projectId,
      memory_db: MEMORY_DB_RELATIVE,
      created_at: new Date().toISOString().slice(0, 10),
      version: 1,
    };
    writeFileSync(harnessPath, JSON.stringify(config, null, 2) + "\n", "utf8");
  }

  // ── SQLite database ────────────────────────────────────────────────────────
  const dbDir = dirname(dbPath);
  mkdirSync(dbDir, { recursive: true });

  const dbCreated = !existsSync(dbPath);
  if (hasSqlite()) {
    const db = new AgentMemoryDB(dbPath);
    db.close(); // triggers schema init
  }

  // ── .gitignore ─────────────────────────────────────────────────────────────
  const gitignorePath = join(projectRoot, ".gitignore");
  let gitignorePatched = false;

  if (existsSync(gitignorePath)) {
    const existing = readFileSync(gitignorePath, "utf8");
    const missingEntries = GITIGNORE_ENTRIES.filter(
      (entry) => !entry.startsWith("#") && !existing.includes(entry),
    );
    if (missingEntries.length > 0) {
      const block = "\n" + GITIGNORE_ENTRIES.join("\n") + "\n";
      writeFileSync(gitignorePath, existing + block, "utf8");
      gitignorePatched = true;
    }
  }

  return { projectRoot, projectId, dbPath, harnessCreated, dbCreated, gitignorePatched };
}

// ─────────────────────────────────────────────────────────────────────────────
// CLI entry point
// ─────────────────────────────────────────────────────────────────────────────

export function main(): void {
  const args = process.argv.slice(2);
  const nameIdx = args.indexOf("--project-name");
  const projectName = nameIdx !== -1 ? args[nameIdx + 1] : undefined;

  const projectRoot = findProjectRoot(process.cwd());
  const result = initMemory(projectRoot, projectName);

  if (!result.harnessCreated) {
    process.stdout.write(
      warn(`Agent memory already initialised for "${result.projectId}" — skipping.`) + "\n",
    );
    process.stdout.write(`  DB: ${result.dbPath}\n`);
    return;
  }

  process.stdout.write(ok(`Agent memory initialised for "${result.projectId}"`) + "\n");
  process.stdout.write(`  Project root : ${result.projectRoot}\n`);
  process.stdout.write(`  Database     : ${result.dbPath}\n`);
  if (!hasSqlite()) {
    process.stdout.write(
      warn("  better-sqlite3 not available — DB schema will be created on first collect run.") + "\n",
    );
  }
  if (result.gitignorePatched) {
    process.stdout.write(`  .gitignore   : patched\n`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
