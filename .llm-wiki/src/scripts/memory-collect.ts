/**
 * src/scripts/memory-collect.ts
 *
 * Runs all four agent adapters and prints a summary table.
 *
 * Usage:
 *   node dist/scripts/memory-collect.js
 *   npm run memory:collect
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ok, warn } from "../cli/ui.js";
import { AgentMemoryDB } from "../agents/memory-db.js";
import { collectAll } from "../agents/collect.js";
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

export async function main(): Promise<void> {
  if (!hasSqlite()) {
    process.stdout.write(warn("better-sqlite3 not available — cannot collect agent memory.") + "\n");
    process.exit(1);
  }

  const found = findHarness(process.cwd());
  if (!found) {
    process.stdout.write(
      warn("No .harness file found. Run: npm run memory:init") + "\n",
    );
    process.exit(1);
  }

  const { config, projectRoot } = found;
  const dbPath = join(projectRoot, config.memory_db);
  const wikiRoot = join(projectRoot, ".llm-wiki");

  const db = new AgentMemoryDB(dbPath);
  let results;
  try {
    results = await collectAll(db, config, projectRoot, wikiRoot);
  } finally {
    db.close();
  }

  // ── Print summary table ─────────────────────────────────────────────────
  let totalSessions = 0;
  let totalEvents = 0;

  process.stdout.write("\n");
  for (const r of results) {
    const status = r.error ? "✗" : ok("✓").replace(/\n/g, "");
    const sessStr = `${r.sessions_added} session${r.sessions_added === 1 ? "" : "s"}`;
    const evtStr = `${r.events_added.toLocaleString()} events`;
    const skipStr = r.skipped > 0 ? `  (${r.skipped} skipped)` : "";
    const errStr = r.error ? `  ⚠ ${r.error}` : "";
    process.stdout.write(
      `  ${status} ${r.adapter.padEnd(8)}  ${sessStr.padStart(12)},  ${evtStr.padStart(12)}${skipStr}${errStr}\n`,
    );
    totalSessions += r.sessions_added;
    totalEvents += r.events_added;
  }
  process.stdout.write(
    `  ${"─".repeat(52)}\n` +
    `  ${"Total".padEnd(10)}  ${String(totalSessions).padStart(10)} sessions,  ${totalEvents.toLocaleString().padStart(10)} events\n\n`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    process.stderr.write(String(e) + "\n");
    process.exit(1);
  });
}
