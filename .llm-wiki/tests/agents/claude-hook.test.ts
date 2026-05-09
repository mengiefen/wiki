/**
 * tests/agents/claude-hook.test.ts
 *
 * Tests for the Claude Code real-time hook: verifies that PostToolUse,
 * SessionStart, and Stop payloads are correctly written to AgentMemoryDB.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AgentMemoryDB } from "../../src/agents/memory-db.js";
import { hasSqlite } from "../../src/lib/utils/sqlite-loader.js";

const SKIP = !hasSqlite();

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Simulate what claude-hook.ts main() does given a payload, cwd, and existing db.
 * We import and call the internal logic directly by re-implementing the same
 * sequence so we can test it without spawning a subprocess.
 */
function runHook(
  db: AgentMemoryDB,
  config: { project_id: string; project_name: string; memory_db: string },
  payload: {
    session_id: string;
    cwd?: string;
    hook_event_name: string;
    tool_name?: string;
    tool_input?: unknown;
    tool_result?: unknown;
  },
): void {
  const cwd = payload.cwd ?? "/test/project";
  const nowMs = Date.now();
  const sessionId = payload.session_id;

  if (!db.sessionExists(sessionId)) {
    db.upsertSession({
      id: sessionId,
      agent: "claude",
      project_id: config.project_id,
      project_path: cwd,
      started_at: nowMs,
    });
  }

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
      db.markSessionEnded(sessionId, nowMs);
      break;
    }
    case "SessionStart":
    default:
      break;
  }
}

const CONFIG = {
  project_id: "test-project",
  project_name: "Test Project",
  memory_db: "agents/memory.db",
};

// ─────────────────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────────────────

describe("claude-hook (PostToolUse)", () => {
  it("creates session on first PostToolUse", { skip: SKIP }, () => {
    const db = new AgentMemoryDB(":memory:");
    runHook(db, CONFIG, {
      session_id: "sess-001",
      hook_event_name: "PostToolUse",
      tool_name: "Edit",
      tool_input: { file: "src/main.ts" },
    });
    expect(db.sessionExists("sess-001")).toBe(true);
    db.close();
  });

  it("inserts a tool_call event", { skip: SKIP }, () => {
    const db = new AgentMemoryDB(":memory:");
    runHook(db, CONFIG, {
      session_id: "sess-002",
      hook_event_name: "PostToolUse",
      tool_name: "Read",
      tool_input: { path: "README.md" },
      tool_result: { content: "hello" },
    });
    const events = db.eventsForSession("sess-002");
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("tool_call");
    expect(events[0].tool_name).toBe("Read");
    expect(events[0].tool_input).toContain("README.md");
    expect(events[0].tool_output).toContain("hello");
    db.close();
  });

  it("increments seq for successive tool calls", { skip: SKIP }, () => {
    const db = new AgentMemoryDB(":memory:");
    runHook(db, CONFIG, {
      session_id: "sess-003",
      hook_event_name: "PostToolUse",
      tool_name: "Edit",
    });
    runHook(db, CONFIG, {
      session_id: "sess-003",
      hook_event_name: "PostToolUse",
      tool_name: "Bash",
    });
    const events = db.eventsForSession("sess-003");
    expect(events).toHaveLength(2);
    expect(events[0].seq).toBe(0);
    expect(events[1].seq).toBe(1);
    db.close();
  });

  it("skips inserting event when tool_name is absent", { skip: SKIP }, () => {
    const db = new AgentMemoryDB(":memory:");
    runHook(db, CONFIG, {
      session_id: "sess-004",
      hook_event_name: "PostToolUse",
      // tool_name absent
    });
    const events = db.eventsForSession("sess-004");
    expect(events).toHaveLength(0);
    db.close();
  });
});

describe("claude-hook (Stop)", () => {
  it("marks session with ended_at on Stop", { skip: SKIP }, () => {
    const db = new AgentMemoryDB(":memory:");
    // First create session via PostToolUse
    runHook(db, CONFIG, {
      session_id: "sess-stop-001",
      hook_event_name: "PostToolUse",
      tool_name: "Edit",
    });
    // Then Stop
    runHook(db, CONFIG, {
      session_id: "sess-stop-001",
      hook_event_name: "Stop",
    });
    const sessions = db.recentSessions("test-project", 5);
    const s = sessions.find((x) => x.id === "sess-stop-001");
    expect(s).toBeDefined();
    expect(s!.ended_at).toBeDefined();
    db.close();
  });
});

describe("claude-hook (SessionStart)", () => {
  it("creates session on SessionStart", { skip: SKIP }, () => {
    const db = new AgentMemoryDB(":memory:");
    runHook(db, CONFIG, {
      session_id: "sess-start-001",
      hook_event_name: "SessionStart",
    });
    expect(db.sessionExists("sess-start-001")).toBe(true);
    db.close();
  });

  it("does not insert events on SessionStart", { skip: SKIP }, () => {
    const db = new AgentMemoryDB(":memory:");
    runHook(db, CONFIG, {
      session_id: "sess-start-002",
      hook_event_name: "SessionStart",
    });
    const events = db.eventsForSession("sess-start-002");
    expect(events).toHaveLength(0);
    db.close();
  });
});

describe("nextEventSeq", () => {
  it("returns 0 for a session with no events", { skip: SKIP }, () => {
    const db = new AgentMemoryDB(":memory:");
    db.upsertSession({
      id: "seq-sess-001",
      agent: "claude",
      project_id: "test-project",
      project_path: "/test",
      started_at: Date.now(),
    });
    expect(db.nextEventSeq("seq-sess-001")).toBe(0);
    db.close();
  });

  it("returns N for a session with N existing events", { skip: SKIP }, () => {
    const db = new AgentMemoryDB(":memory:");
    db.upsertSession({
      id: "seq-sess-002",
      agent: "claude",
      project_id: "test-project",
      project_path: "/test",
      started_at: Date.now(),
    });
    db.insertEvent({ session_id: "seq-sess-002", seq: 0, ts: Date.now(), kind: "tool_call", tool_name: "Edit" });
    db.insertEvent({ session_id: "seq-sess-002", seq: 1, ts: Date.now(), kind: "tool_call", tool_name: "Bash" });
    expect(db.nextEventSeq("seq-sess-002")).toBe(2);
    db.close();
  });
});
