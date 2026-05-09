/**
 * src/scripts/memory-query.ts
 *
 * FTS5 keyword search over agent memory events.
 *
 * Usage:
 *   node dist/scripts/memory-query.js <keyword...>
 *   npm run memory:query -- auth login
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { AgentMemoryDB } from "../agents/memory-db.js";
import { searchFts } from "../agents/query.js";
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

  const terms = process.argv.slice(2).join(" ").trim();
  if (!terms) {
    process.stderr.write("Usage: memory:query <keyword...>\n");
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
    const results = searchFts(db, config.project_id, terms, 20);
    if (results.length === 0) {
      process.stdout.write(`No results for: "${terms}"\n`);
      return;
    }

    process.stdout.write(`\nFound ${results.length} result(s) for "${terms}":\n\n`);
    for (const r of results) {
      const date = new Date(r.ts).toISOString().slice(0, 16).replace("T", " ");
      process.stdout.write(`  [${date}] ${r.agent.padEnd(8)} ${r.kind.padEnd(16)}`);
      if (r.tool_name) process.stdout.write(` (${r.tool_name})`);
      process.stdout.write("\n");
      const preview = (r.content ?? r.tool_input ?? r.tool_output ?? "").slice(0, 120);
      if (preview) {
        process.stdout.write(`    ${preview.replace(/\n/g, " ")}\n`);
      }
      process.stdout.write("\n");
    }
  } finally {
    db.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
