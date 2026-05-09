import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { WikiSessionDB } from "../../src/lib/utils/session-db.js";
import { hasSqlite } from "../../src/lib/utils/sqlite-loader.js";

// All tests use :memory: SQLite — fast and isolated, no temp file cleanup needed.

const SKIP = !hasSqlite();

describe("WikiSessionDB", () => {
  let db: WikiSessionDB;

  beforeEach(() => {
    if (SKIP) return;
    db = new WikiSessionDB(":memory:");
  });

  afterEach(() => {
    if (SKIP) return;
    db.close();
  });

  it("constructs and closes without throwing", { skip: SKIP }, () => {
    expect(() => new WikiSessionDB(":memory:").close()).not.toThrow();
  });

  // ── ensureSession ─────────────────────────────────────────

  it("creates a new session for a project dir", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    expect(typeof sid).toBe("string");
    expect(sid.length).toBeGreaterThan(0);
  });

  it("returns the SAME session ID on repeated calls (reuse open session)", { skip: SKIP }, () => {
    const sid1 = db.ensureSession("/project/foo");
    const sid2 = db.ensureSession("/project/foo");
    expect(sid1).toBe(sid2);
  });

  it("creates a NEW session after the previous one is closed", { skip: SKIP }, () => {
    const sid1 = db.ensureSession("/project/foo");
    db.closeSession(sid1);
    const sid2 = db.ensureSession("/project/foo");
    expect(sid2).not.toBe(sid1);
  });

  it("creates separate sessions for different project dirs", { skip: SKIP }, () => {
    const sid1 = db.ensureSession("/project/a");
    const sid2 = db.ensureSession("/project/b");
    expect(sid1).not.toBe(sid2);
  });

  // ── getLatestSessionId ────────────────────────────────────

  it("getLatestSessionId returns null when no sessions exist", { skip: SKIP }, () => {
    expect(db.getLatestSessionId("/project/none")).toBeNull();
  });

  it("getLatestSessionId returns the latest session ID", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    expect(db.getLatestSessionId("/project/foo")).toBe(sid);
  });

  it("getLatestSessionId returns latest even after session is closed", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    db.closeSession(sid);
    expect(db.getLatestSessionId("/project/foo")).toBe(sid);
  });

  // ── isOpen / closeSession ─────────────────────────────────

  it("isOpen returns true for a new session", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    expect(db.isOpen(sid)).toBe(true);
  });

  it("isOpen returns false after closeSession", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    db.closeSession(sid);
    expect(db.isOpen(sid)).toBe(false);
  });

  // ── getSessionMeta ────────────────────────────────────────

  it("getSessionMeta returns null for unknown session", { skip: SKIP }, () => {
    expect(db.getSessionMeta("unknown-id")).toBeNull();
  });

  it("getSessionMeta returns correct project_dir", { skip: SKIP }, () => {
    const sid = db.ensureSession("/my/project");
    const meta = db.getSessionMeta(sid);
    expect(meta?.project_dir).toBe("/my/project");
    expect(meta?.completed_at).toBeNull();
    expect(meta?.compact_count).toBe(0);
  });

  // ── incrementCompactCount ─────────────────────────────────

  it("incrementCompactCount increments the counter", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    db.incrementCompactCount(sid);
    db.incrementCompactCount(sid);
    const meta = db.getSessionMeta(sid);
    expect(meta?.compact_count).toBe(2);
  });

  // ── addEvent + getEvents ──────────────────────────────────

  it("addEvent inserts an event and getEvents returns it", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    db.addEvent(sid, "article_write", "file", "knowledge/auth.md");
    const events = db.getEvents(sid);
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe("article_write");
    expect(events[0].category).toBe("file");
    expect(events[0].data).toBe("knowledge/auth.md");
    expect(events[0].session_id).toBe(sid);
  });

  it("events are returned in insertion order", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    db.addEvent(sid, "article_write", "file", "knowledge/a.md");
    db.addEvent(sid, "article_write", "file", "knowledge/b.md");
    db.addEvent(sid, "article_write", "file", "knowledge/c.md");
    const events = db.getEvents(sid);
    expect(events.map((e) => e.data)).toEqual([
      "knowledge/a.md",
      "knowledge/b.md",
      "knowledge/c.md",
    ]);
  });

  it("events are isolated between different sessions", { skip: SKIP }, () => {
    const sid1 = db.ensureSession("/project/a");
    const sid2 = db.ensureSession("/project/b");
    db.addEvent(sid1, "article_write", "file", "a.md");
    db.addEvent(sid2, "article_write", "file", "b.md");
    expect(db.getEvents(sid1).map((e) => e.data)).toEqual(["a.md"]);
    expect(db.getEvents(sid2).map((e) => e.data)).toEqual(["b.md"]);
  });

  // ── Deduplication ─────────────────────────────────────────

  it("dedup: skips duplicate type+data within DEDUP_WINDOW of 5", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    db.addEvent(sid, "article_write", "file", "same.md");
    db.addEvent(sid, "article_write", "file", "same.md");
    db.addEvent(sid, "article_write", "file", "same.md");
    // Only 1 event should be stored despite 3 identical insertions
    expect(db.getEventCount(sid)).toBe(1);
  });

  it("dedup: allows same data after 5+ different events in between", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    db.addEvent(sid, "article_write", "file", "same.md");
    // Insert 5 different events to push "same.md" out of the dedup window
    for (let i = 0; i < 5; i++) {
      db.addEvent(sid, "article_write", "file", `other-${i}.md`);
    }
    // Now re-inserting same.md should be allowed
    db.addEvent(sid, "article_write", "file", "same.md");
    expect(db.getEventCount(sid)).toBe(7);
  });

  it("dedup: different type with same data is NOT a duplicate", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    db.addEvent(sid, "article_write", "file", "same.md");
    db.addEvent(sid, "article_error", "error", "same.md");
    expect(db.getEventCount(sid)).toBe(2);
  });

  // ── FIFO eviction ─────────────────────────────────────────

  it("FIFO eviction: event count never exceeds 1000", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    // Insert 1005 unique events
    for (let i = 0; i < 1005; i++) {
      db.addEvent(sid, "article_write", "file", `file-${i}.md`);
    }
    const count = db.getEventCount(sid);
    expect(count).toBeLessThanOrEqual(1000);
  }, 10_000); // allow 10s for the bulk insert

  it("FIFO eviction: oldest events are removed first", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    for (let i = 0; i < 1005; i++) {
      db.addEvent(sid, "article_write", "file", `file-${i}.md`);
    }
    const events = db.getEvents(sid);
    // The first few events (0, 1, 2, 3, 4) should be evicted
    const paths = events.map((e) => e.data);
    expect(paths).not.toContain("file-0.md");
    expect(paths).not.toContain("file-1.md");
    // Newer events should still exist
    expect(paths).toContain("file-1004.md");
  }, 10_000);

  // ── getEventsByType ───────────────────────────────────────

  it("getEventsByType filters correctly", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    db.addEvent(sid, "article_write", "file", "a.md");
    db.addEvent(sid, "article_error", "error", "b.md");
    db.addEvent(sid, "article_write", "file", "c.md");
    db.addEvent(sid, "decision", "decision", "Use REST not GraphQL");
    const writes = db.getEventsByType(sid, "article_write");
    expect(writes).toHaveLength(2);
    expect(writes.map((e) => e.data)).toEqual(["a.md", "c.md"]);
  });

  // ── getEventCount ─────────────────────────────────────────

  it("getEventCount returns 0 for empty session", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    expect(db.getEventCount(sid)).toBe(0);
  });

  it("getEventCount returns correct count", { skip: SKIP }, () => {
    const sid = db.ensureSession("/project/foo");
    db.addEvent(sid, "article_write", "file", "a.md");
    db.addEvent(sid, "article_write", "file", "b.md");
    expect(db.getEventCount(sid)).toBe(2);
  });
});
