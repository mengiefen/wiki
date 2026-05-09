import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { AgentMemoryDB } from "../../src/agents/memory-db.js";
import { searchFts, recentSessions, topToolCalls } from "../../src/agents/query.js";
import { hasSqlite } from "../../src/lib/utils/sqlite-loader.js";
import type { MemorySession } from "../../src/agents/types.js";

const SKIP = !hasSqlite();

function makeSession(overrides: Partial<MemorySession> = {}): MemorySession {
  return {
    id: `sess-${Math.random().toString(36).slice(2)}`,
    agent: "claude",
    project_id: "proj-abc",
    project_path: "/home/user/proj",
    started_at: Date.now(),
    ...overrides,
  };
}

describe("query helpers", () => {
  let db: AgentMemoryDB;

  beforeEach(() => {
    if (SKIP) return;
    db = new AgentMemoryDB(":memory:");
  });

  afterEach(() => {
    if (SKIP) return;
    db.close();
  });

  // ── searchFts ───────────────────────────────────────────────────────────

  it("searchFts returns empty array on empty db", { skip: SKIP }, () => {
    expect(searchFts(db, "proj-abc", "anything")).toEqual([]);
  });

  it("searchFts finds content inserted into memory_events", { skip: SKIP }, () => {
    const s = makeSession();
    db.upsertSession(s);
    db.insertEvent({ session_id: s.id, seq: 1, ts: Date.now(), kind: "user_message", content: "authenticate with JWT tokens" });

    const results = searchFts(db, "proj-abc", "JWT");
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].session_id).toBe(s.id);
    expect(results[0].agent).toBe("claude");
  });

  it("searchFts returns agent field correctly", { skip: SKIP }, () => {
    const s = makeSession({ agent: "codex" });
    db.upsertSession(s);
    db.insertEvent({ session_id: s.id, seq: 1, ts: Date.now(), kind: "tool_call", tool_name: "ReadFile" });

    const results = searchFts(db, "proj-abc", "ReadFile");
    expect(results[0].agent).toBe("codex");
  });

  it("searchFts returns empty array when no match", { skip: SKIP }, () => {
    const s = makeSession();
    db.upsertSession(s);
    db.insertEvent({ session_id: s.id, seq: 1, ts: Date.now(), kind: "user_message", content: "something" });

    expect(searchFts(db, "proj-abc", "nonexistent_xyz_abc")).toEqual([]);
  });

  it("searchFts respects limit", { skip: SKIP }, () => {
    const s = makeSession();
    db.upsertSession(s);
    for (let i = 0; i < 10; i++) {
      db.insertEvent({ session_id: s.id, seq: i + 1, ts: Date.now(), kind: "user_message", content: `token keyword ${i}` });
    }
    const results = searchFts(db, "proj-abc", "keyword", 3);
    expect(results).toHaveLength(3);
  });

  // ── recentSessions ─────────────────────────────────────────────────────

  it("recentSessions returns empty array when no sessions", { skip: SKIP }, () => {
    expect(recentSessions(db, "nonexistent", 10)).toEqual([]);
  });

  it("recentSessions returns sessions for the correct project only", { skip: SKIP }, () => {
    const s1 = makeSession({ project_id: "proj-abc" });
    const s2 = makeSession({ project_id: "other-proj" });
    db.upsertSession(s1);
    db.upsertSession(s2);

    const results = recentSessions(db, "proj-abc", 10);
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe(s1.id);
  });

  it("recentSessions orders by started_at DESC", { skip: SKIP }, () => {
    const old = makeSession({ started_at: 1_000_000 });
    const recent = makeSession({ started_at: 9_000_000 });
    const mid = makeSession({ started_at: 5_000_000 });
    db.upsertSession(old);
    db.upsertSession(recent);
    db.upsertSession(mid);

    const results = recentSessions(db, "proj-abc", 10);
    expect(results[0].id).toBe(recent.id);
    expect(results[1].id).toBe(mid.id);
    expect(results[2].id).toBe(old.id);
  });

  it("recentSessions respects limit", { skip: SKIP }, () => {
    for (let i = 0; i < 5; i++) {
      db.upsertSession(makeSession({ started_at: i * 1000 }));
    }
    const results = recentSessions(db, "proj-abc", 3);
    expect(results).toHaveLength(3);
  });

  it("recentSessions returns all optional fields", { skip: SKIP }, () => {
    const s = makeSession({
      model: "claude-opus-4-5",
      git_branch: "main",
      git_sha: "abc123",
      first_prompt: "Implement auth",
    });
    db.upsertSession(s);

    const [result] = recentSessions(db, "proj-abc", 1);
    expect(result.model).toBe("claude-opus-4-5");
    expect(result.git_branch).toBe("main");
    expect(result.first_prompt).toBe("Implement auth");
  });

  // ── topToolCalls ────────────────────────────────────────────────────────

  it("topToolCalls returns empty array when no tool events", { skip: SKIP }, () => {
    const s = makeSession();
    db.upsertSession(s);
    db.insertEvent({ session_id: s.id, seq: 1, ts: Date.now(), kind: "user_message", content: "hello" });

    expect(topToolCalls(db, "proj-abc", 10)).toEqual([]);
  });

  it("topToolCalls counts correctly", { skip: SKIP }, () => {
    const s = makeSession();
    db.upsertSession(s);
    db.insertEvent({ session_id: s.id, seq: 1, ts: 1000, kind: "tool_call", tool_name: "Edit" });
    db.insertEvent({ session_id: s.id, seq: 2, ts: 2000, kind: "tool_call", tool_name: "Edit" });
    db.insertEvent({ session_id: s.id, seq: 3, ts: 3000, kind: "tool_call", tool_name: "Read" });

    const stats = topToolCalls(db, "proj-abc", 10);
    expect(stats[0].tool_name).toBe("Edit");
    expect(stats[0].count).toBe(2);
    expect(stats[1].tool_name).toBe("Read");
    expect(stats[1].count).toBe(1);
  });

  it("topToolCalls reports last_used as the MAX ts", { skip: SKIP }, () => {
    const s = makeSession();
    db.upsertSession(s);
    db.insertEvent({ session_id: s.id, seq: 1, ts: 1000, kind: "tool_call", tool_name: "Edit" });
    db.insertEvent({ session_id: s.id, seq: 2, ts: 9000, kind: "tool_call", tool_name: "Edit" });

    const [stat] = topToolCalls(db, "proj-abc", 10);
    expect(stat.last_used).toBe(9000);
  });

  it("topToolCalls only counts events from the requested project", { skip: SKIP }, () => {
    const s1 = makeSession({ project_id: "proj-abc" });
    const s2 = makeSession({ project_id: "other" });
    db.upsertSession(s1);
    db.upsertSession(s2);
    db.insertEvent({ session_id: s1.id, seq: 1, ts: 1, kind: "tool_call", tool_name: "Edit" });
    db.insertEvent({ session_id: s2.id, seq: 1, ts: 2, kind: "tool_call", tool_name: "Edit" });

    const stats = topToolCalls(db, "proj-abc", 10);
    expect(stats[0].count).toBe(1); // only s1's event
  });

  it("topToolCalls respects limit", { skip: SKIP }, () => {
    const s = makeSession();
    db.upsertSession(s);
    const tools = ["Edit", "Read", "Write", "Bash", "Search"];
    tools.forEach((t, i) =>
      db.insertEvent({ session_id: s.id, seq: i + 1, ts: i * 100, kind: "tool_call", tool_name: t }),
    );

    expect(topToolCalls(db, "proj-abc", 3)).toHaveLength(3);
  });
});
