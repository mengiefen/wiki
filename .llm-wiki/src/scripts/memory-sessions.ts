/**
 * src/scripts/memory-sessions.ts
 *
 * Lists recent sessions across all agents for the current project.
 *
 * Usage:
 *   node dist/scripts/memory-sessions.js [limit]
 *   npm run memory:sessions
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { AgentMemoryDB } from "../agents/memory-db.js";
import { recentSessions } from "../agents/query.js";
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

  const limit = Number(process.argv[2] ?? "20");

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
    const sessions = recentSessions(db, config.project_id, limit);
    if (sessions.length === 0) {
      process.stdout.write("No sessions found.\n");
      return;
    }

    const COL = { date: 20, agent: 10, branch: 20, id: 16, prompt: 40 };
    const header =
      "Date".padEnd(COL.date) +
      "Agent".padEnd(COL.agent) +
      "Branch".padEnd(COL.branch) +
      "ID".padEnd(COL.id) +
      "First Prompt";
    process.stdout.write("\n" + header + "\n");
    process.stdout.write("─".repeat(header.length) + "\n");

    for (const s of sessions) {
      const date = new Date(s.started_at).toISOString().slice(0, 16).replace("T", " ");
      const branch = (s.git_branch ?? "").slice(0, COL.branch - 1);
      const prompt = (s.first_prompt ?? "").slice(0, COL.prompt).replace(/\n/g, " ");
      process.stdout.write(
        date.padEnd(COL.date) +
        s.agent.padEnd(COL.agent) +
        branch.padEnd(COL.branch) +
        s.id.slice(0, 15).padEnd(COL.id) +
        prompt +
        "\n",
      );
    }
    process.stdout.write("\n");
  } finally {
    db.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
