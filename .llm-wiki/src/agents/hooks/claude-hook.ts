/**
 * claude-hook.ts — Real-time Claude Code hook for agent memory.
 *
 * Claude Code invokes this script at key lifecycle events by piping JSON to
 * stdin. The hook writes every event into the project's memory.db immediately,
 * so the memory store is always up-to-date even between batch ingest runs.
 *
 * Supported hook events (configure in ~/.claude/settings.json or
 * .claude/settings.json):
 *   - PostToolUse   — fires after each tool call completes
 *   - Stop          — fires when the assistant finishes a turn
 *   - SessionStart  — fires when a new Claude Code session begins
 *
 * Claude hook stdin schema:
 * ```json
 * {
 *   "session_id":      "uuid",
 *   "transcript_path": "/abs/path/to/session.jsonl",
 *   "cwd":             "/abs/path/to/project",
 *   "hook_event_name": "PostToolUse" | "Stop" | "SessionStart",
 *   "tool_name":       "Edit",              // PostToolUse only
 *   "tool_input":      { ... },             // PostToolUse only
 *   "tool_result":     { ... }              // PostToolUse only
 * }
 * ```
 *
 * Exit codes:
 *   0 — success (or graceful no-op when SQLite unavailable)
 *   1 — fatal error (Claude Code will surface this to the user)
 *   2 — (PostToolUse only) block the tool and abort — NOT used here
 *
 * Registration (.claude/settings.json):
 * ```json
 * {
 *   "hooks": {
 *     "PostToolUse": [{ "matcher": "", "hooks": [{ "type": "command",
 *       "command": "node /path/to/.llm-wiki/dist/agents/hooks/claude-hook.js" }]}],
 *     "Stop":        [{ "hooks": [{ "type": "command",
 *       "command": "node /path/to/.llm-wiki/dist/agents/hooks/claude-hook.js" }]}],
 *     "SessionStart":[{ "hooks": [{ "type": "command",
 *       "command": "node /path/to/.llm-wiki/dist/agents/hooks/claude-hook.js" }]}]
 *   }
 * }
 * ```
 *
 * The script is designed to be zero-latency from Claude's perspective: all
 * file I/O is synchronous via better-sqlite3 and it exits immediately.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { AgentMemoryDB } from "../memory-db.js";
import { hasSqlite } from "../../lib/utils/sqlite-loader.js";
import type { MemoryConfig } from "../types.js";

// ─────────────────────────────────────────────────────────────────────────────
// Claude hook stdin payload types
// ─────────────────────────────────────────────────────────────────────────────

interface ClaudeHookPayload {
  session_id: string;
  transcript_path?: string;
  cwd?: string;
  hook_event_name: "PostToolUse" | "Stop" | "SessionStart" | string;
  tool_name?: string;
  tool_input?: unknown;
  tool_result?: unknown;
}

// ─────────────────────────────────────────────────────────────────────────────
// .harness resolution
// ─────────────────────────────────────────────────────────────────────────────

function findHarness(
  startDir: string,
): { config: MemoryConfig; projectRoot: string } | null {
  let current = resolve(startDir);
  for (let i = 0; i < 10; i++) {
    const hp = join(current, ".harness");
    if (existsSync(hp)) {
      try {
        const config = JSON.parse(readFileSync(hp, "utf8")) as MemoryConfig;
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

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  if (!hasSqlite()) {
    // Silently exit — hooks must never block Claude
    process.exit(0);
  }

  // Read stdin synchronously
  let raw = "";
  try {
    const { readFileSync } = await import("node:fs");
    raw = readFileSync("/dev/stdin", "utf8").trim();
  } catch {
    // Some platforms don't support /dev/stdin; fall back to stream
    raw = await new Promise<string>((resolve) => {
      const chunks: Buffer[] = [];
      process.stdin.on("data", (d: Buffer) => chunks.push(d));
      process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8").trim()));
      process.stdin.resume();
    });
  }

  if (!raw) process.exit(0);

  let payload: ClaudeHookPayload;
  try {
    payload = JSON.parse(raw) as ClaudeHookPayload;
  } catch {
    process.exit(0); // malformed payload — silent exit
  }

  const cwd = payload.cwd ?? process.cwd();
  const found = findHarness(cwd);
  if (!found) process.exit(0); // no .harness — not a memory-enabled project

  const { config, projectRoot } = found;
  const dbPath = join(projectRoot, config.memory_db);

  const db = new AgentMemoryDB(dbPath);
  try {
    const nowMs = Date.now();
    const sessionId = payload.session_id;

    // ── Ensure the session row exists ────────────────────────────────────────
    if (!db.sessionExists(sessionId)) {
      db.upsertSession({
        id: sessionId,
        agent: "claude",
        project_id: config.project_id,
        project_path: cwd,
        started_at: nowMs,
      });
    }

    // ── Handle per-event type ────────────────────────────────────────────────
    switch (payload.hook_event_name) {
      case "PostToolUse": {
        if (payload.tool_name) {
          const seq = db.nextEventSeq(sessionId);
          db.insertEvent({
            session_id: sessionId,
            seq,
            ts: nowMs,
            kind: "tool_call",
            tool_name: payload.tool_name,
            tool_input: payload.tool_input !== undefined
              ? JSON.stringify(payload.tool_input).slice(0, 4000)
              : undefined,
            tool_output: payload.tool_result !== undefined
              ? JSON.stringify(payload.tool_result).slice(0, 4000)
              : undefined,
          });
        }
        break;
      }

      case "Stop": {
        // Mark session ended — the batch JSONL adapter will fill in the full
        // transcript on the next `memory:collect` run.
        db.markSessionEnded(sessionId, nowMs);
        break;
      }

      case "SessionStart": {
        // Session row already ensured above — nothing extra needed.
        break;
      }

      default:
        break;
    }
  } finally {
    db.close();
  }

  process.exit(0);
}

main().catch(() => process.exit(0)); // never block Claude on error
