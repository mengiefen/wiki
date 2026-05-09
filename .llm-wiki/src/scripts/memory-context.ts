/**
 * src/scripts/memory-context.ts
 *
 * Prints the <agent_memory> XML context block to stdout.
 * Used to preview what gets injected at session start.
 *
 * Usage:
 *   node dist/scripts/memory-context.js
 *   npm run memory:context
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { AgentMemoryDB } from "../agents/memory-db.js";
import { buildMemoryContext } from "../agents/context.js";
import { hasSqlite } from "../lib/utils/sqlite-loader.js";
import type { MemoryConfig } from "../agents/types.js";

function findHarness(startDir: string): { config: MemoryConfig; projectRoot: string } | null {
  let current = resolve(startDir);
  for (let i = 0; i < 10; i++) {
    const harnessPath = join(current, ".harness");
    if (existsSync(harnessPath)) {
      try {
        const config = JSON.parse(readFileSync(harnessPath, "utf8")) as MemoryConfig;
        return { config, projectRoot: current };
      } catch {
        return null;
      }
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

export function main(): void {
  if (!hasSqlite()) {
    process.stderr.write("better-sqlite3 not available\n");
    process.exit(1);
  }

  const found = findHarness(process.cwd());
  if (!found) {
    process.stderr.write("No .harness file found. Run: npm run memory:init\n");
    process.exit(1);
  }

  const { config, projectRoot } = found;
  const dbPath = join(projectRoot, config.memory_db);
  if (!existsSync(dbPath)) {
    process.stderr.write("Memory DB not found. Run: npm run memory:collect\n");
    process.exit(1);
  }

  const db = new AgentMemoryDB(dbPath);
  try {
    const xml = buildMemoryContext(db, config);
    if (!xml) {
      process.stdout.write("(no sessions — run memory:collect first)\n");
      return;
    }
    process.stdout.write(xml + "\n");
  } finally {
    db.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
