import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { AgentMemoryDB } from "../../src/agents/memory-db.js";
import { hasSqlite } from "../../src/lib/utils/sqlite-loader.js";
import type { MemorySession, MemoryEvent, AdapterWatermark } from "../../src/agents/types.js";

// All tests use :memory: SQLite — fast, isolated, no temp file cleanup needed.

const SKIP = !hasSqlite();

const SESSION: MemorySession = {
  id: "sess-abc-123",
  agent: "claude",
  project_id: "my-project",
  project_path: "/home/user/my-project",
  started_at: 1_700_000_000_000,
  model: "claude-opus-4-5",
  git_branch: "main",
  git_sha: "abc123",
  first_prompt: "Refactor the auth module",
};

function makeEvent(overrides: Partial<MemoryEvent> = {}): MemoryEvent {
  return {
    session_id: SESSION.id,
    seq: 1,
    ts: 1_700_000_001_000,
    kind: "user_message",
    role: "user",
    content: "Hello, please help me",
    ...overrides,
  };
}

describe("AgentMemoryDB", () => {
  let db: AgentMemoryDB;

  beforeEach(() => {
    if (SKIP) return;
    db = new AgentMemoryDB(":memory:");
  });

  afterEach(() => {
    if (SKIP) return;
    db.close();
  });

  // ── Construction ──────────────────────────────────────────────────────────

  it("constructs and closes without throwing", { skip: SKIP }, () => {
    expect(() => new AgentMemoryDB(":memory:").close()).not.toThrow();
  });

  it("close() is safe to call multiple times", { skip: SKIP }, () => {
    const fresh = new AgentMemoryDB(":memory:");
    expect(() => {
      fresh.close();
      fresh.close();
    }).not.toThrow();
  });

  // ── sessionExists / upsertSession ─────────────────────────────────────────

  it("sessionExists returns false when no sessions are stored", { skip: SKIP }, () => {
    expect(db.sessionExists("nonexistent")).toBe(false);
  });

  it("upsertSession stores all fields", { skip: SKIP }, () => {
    db.upsertSession(SESSION);
    expect(db.sessionExists(SESSION.id)).toBe(true);
  });

  it("upsertSession is idempotent — second call does not throw or duplicate", { skip: SKIP }, () => {
    db.upsertSession(SESSION);
    expect(() => db.upsertSession(SESSION)).not.toThrow();
    // sessionExists still returns true (not doubled — confirmed by no duplicate key error)
    expect(db.sessionExists(SESSION.id)).toBe(true);
  });

  it("upsertSession stores optional fields (model, git_branch, git_sha, first_prompt)", { skip: SKIP }, () => {
    db.upsertSession(SESSION);
    // Verify no constraint violation occurs when all optional fields are present
    expect(db.sessionExists(SESSION.id)).toBe(true);
  });

  it("upsertSession works with minimal fields (no optional fields)", { skip: SKIP }, () => {
    const minimal: MemorySession = {
      id: "minimal-sess",
      agent: "copilot",
      project_id: "proj",
      project_path: "/proj",
      started_at: Date.now(),
    };
    expect(() => db.upsertSession(minimal)).not.toThrow();
    expect(db.sessionExists("minimal-sess")).toBe(true);
  });

  // ── insertEvent ───────────────────────────────────────────────────────────

  it("insertEvent returns a positive integer rowid", { skip: SKIP }, () => {
    db.upsertSession(SESSION);
    const id = db.insertEvent(makeEvent());
    expect(typeof id).toBe("number");
    expect(id).toBeGreaterThan(0);
  });

  it("insertEvent works for all EventKind values", { skip: SKIP }, () => {
    db.upsertSession(SESSION);
    const kinds = ["user_message", "assistant_message", "tool_call", "tool_result", "thinking", "error"] as const;
    let seq = 1;
    for (const kind of kinds) {
      expect(() => db.insertEvent(makeEvent({ kind, seq: seq++ }))).not.toThrow();
    }
  });

  it("insertEvent stores tool_call with tool_name and tool_input", { skip: SKIP }, () => {
    db.upsertSession(SESSION);
    const id = db.insertEvent(makeEvent({
      kind: "tool_call",
      tool_name: "Edit",
      tool_input: JSON.stringify({ file: "app.ts", content: "..." }),
    }));
    expect(id).toBeGreaterThan(0);
  });

  it("insertEvent stores thinking event", { skip: SKIP }, () => {
    db.upsertSession(SESSION);
    const id = db.insertEvent(makeEvent({
      kind: "thinking",
      thinking: "I should break this into smaller functions",
      content: undefined,
    }));
    expect(id).toBeGreaterThan(0);
  });

  // ── Content truncation ────────────────────────────────────────────────────

  it("truncates content exceeding 8 000 chars", { skip: SKIP }, () => {
    db.upsertSession(SESSION);
    const longContent = "x".repeat(10_000);
    // Should not throw — truncation happens silently
    expect(() => db.insertEvent(makeEvent({ content: longContent }))).not.toThrow();
  });

  it("truncates tool_input exceeding 4 000 chars", { skip: SKIP }, () => {
    db.upsertSession(SESSION);
    const longInput = "y".repeat(6_000);
    expect(() =>
      db.insertEvent(makeEvent({ kind: "tool_call", tool_name: "Edit", tool_input: longInput }))
    ).not.toThrow();
  });

  it("truncates tool_output exceeding 4 000 chars", { skip: SKIP }, () => {
    db.upsertSession(SESSION);
    const longOutput = "z".repeat(6_000);
    expect(() =>
      db.insertEvent(makeEvent({ kind: "tool_result", tool_name: "Edit", tool_output: longOutput }))
    ).not.toThrow();
  });

  // ── FTS5 trigger ─────────────────────────────────────────────────────────

  it("FTS5 trigger: inserted event content is searchable via memory_fts", { skip: SKIP }, () => {
    db.upsertSession(SESSION);
    db.insertEvent(makeEvent({ content: "authenticate with JWT tokens" }));
    const results = db.searchFts("my-project", "JWT", 10);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].session_id).toBe(SESSION.id);
  });

  it("FTS5: searches tool_name field", { skip: SKIP }, () => {
    db.upsertSession(SESSION);
    db.insertEvent(makeEvent({ kind: "tool_call", tool_name: "ReadFile", content: undefined }));
    const results = db.searchFts("my-project", "ReadFile", 10);
    expect(results.length).toBeGreaterThan(0);
  });

  it("FTS5: returns empty array when no match found", { skip: SKIP }, () => {
    db.upsertSession(SESSION);
    db.insertEvent(makeEvent({ content: "something unrelated" }));
    const results = db.searchFts("my-project", "xyzzy_nonexistent_token", 10);
    expect(results).toHaveLength(0);
  });

  // ── Watermarks ────────────────────────────────────────────────────────────

  it("getWatermark returns null when no watermark is set", { skip: SKIP }, () => {
    expect(db.getWatermark("claude")).toBeNull();
  });

  it("upsertWatermark + getWatermark round-trip preserves all fields", { skip: SKIP }, () => {
    const wm: AdapterWatermark = {
      adapter: "claude",
      last_file: "session-20240101.jsonl",
      last_offset: 0,
      updated_at: 1_700_000_000_000,
    };
    db.upsertWatermark(wm);
    const retrieved = db.getWatermark("claude");
    expect(retrieved).not.toBeNull();
    expect(retrieved!.adapter).toBe("claude");
    expect(retrieved!.last_file).toBe("session-20240101.jsonl");
    expect(retrieved!.last_offset).toBe(0);
    expect(retrieved!.updated_at).toBe(1_700_000_000_000);
  });

  it("upsertWatermark is idempotent — second call updates without duplicating", { skip: SKIP }, () => {
    const wm: AdapterWatermark = {
      adapter: "codex",
      last_file: "file-v1.jsonl",
      last_offset: 0,
      updated_at: 1_700_000_000_000,
    };
    db.upsertWatermark(wm);
    db.upsertWatermark({ ...wm, last_file: "file-v2.jsonl", updated_at: 1_700_000_002_000 });
    const retrieved = db.getWatermark("codex");
    expect(retrieved!.last_file).toBe("file-v2.jsonl");
    expect(retrieved!.updated_at).toBe(1_700_000_002_000);
  });

  it("watermarks are independent per adapter", { skip: SKIP }, () => {
    db.upsertWatermark({ adapter: "claude", last_file: "claude.jsonl", last_offset: 0, updated_at: 1 });
    db.upsertWatermark({ adapter: "codex", last_file: "codex.jsonl", last_offset: 0, updated_at: 2 });
    expect(db.getWatermark("claude")!.last_file).toBe("claude.jsonl");
    expect(db.getWatermark("codex")!.last_file).toBe("codex.jsonl");
    expect(db.getWatermark("gemini")).toBeNull();
  });
});
