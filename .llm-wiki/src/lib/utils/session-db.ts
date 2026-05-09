/**
 * WikiSessionDB — Persistent SQLite event store for .llm-wiki sessions.
 *
 * Adapted from context-mode (mksglu/context-mode src/session/db.ts).
 * Tracks compile-run events (article writes, errors, decisions, rules) so
 * long agentic sessions can survive context-window compaction. After
 * compaction, calling `session.snapshot()` produces an XML resume block the
 * agent can use to pick up where it left off.
 *
 * Schema
 * ──────
 * `session_meta`   — One row per session: project dir, start/end times,
 *                    compact count.
 * `session_events` — One row per event: type, category, data, priority.
 *                    FIFO-evicted at 1000 rows per session; deduped within
 *                    a window of 5 consecutive events of the same type+data.
 *
 * Optional dependency
 * ───────────────────
 * `better-sqlite3` is an optional dep. Always guard with `hasSqlite()` from
 * `sqlite-loader.ts` before constructing `WikiSessionDB`.
 *
 * @example
 * ```typescript
 * import { hasSqlite } from "./sqlite-loader.js";
 * import { WikiSessionDB } from "./session-db.js";
 *
 * if (!hasSqlite()) return; // graceful no-op
 *
 * const db = new WikiSessionDB(":memory:");
 * const sid = db.ensureSession("/my/project");
 * db.addEvent(sid, "article_write", "file", "knowledge/auth.md");
 * const events = db.getEvents(sid);
 * db.close();
 * ```
 */

import { loadDatabase } from "./sqlite-loader.js";
import type { Database } from "./sqlite-loader.js";
import { createHash } from "node:crypto";

// ─────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────

/** A single stored event row. */
export interface StoredEvent {
  id: number;
  session_id: string;
  type: string;
  category: string;
  priority: number;
  data: string;
  created_at: string;
}

/** Session metadata row. */
export interface SessionMeta {
  session_id: string;
  project_dir: string;
  started_at: string;
  completed_at: string | null;
  compact_count: number;
}

// ─────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────

/** Maximum events stored per session before FIFO eviction. */
const MAX_EVENTS = 1000;

/** How many recent events to check for deduplication. */
const DEDUP_WINDOW = 5;

// ─────────────────────────────────────────────────────────
// WikiSessionDB
// ─────────────────────────────────────────────────────────

export class WikiSessionDB {
  private readonly db: Database;

  /**
   * Open or create a SQLite database at `dbPath`.
   *
   * Pass `":memory:"` for in-memory test databases.
   *
   * @param dbPath - Absolute path to `.db` file or `":memory:"`.
   * @throws {Error} When `better-sqlite3` is unavailable (check `hasSqlite()` first).
   */
  constructor(dbPath: string) {
    const db = loadDatabase(dbPath);
    if (!db) {
      throw new Error(
        "WikiSessionDB: better-sqlite3 is not installed. " +
          "Install it with: npm install better-sqlite3",
      );
    }
    this.db = db;
    this.initSchema();
  }

  // ── Schema ──────────────────────────────────────────────

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS session_meta (
        session_id   TEXT PRIMARY KEY,
        project_dir  TEXT NOT NULL,
        started_at   TEXT NOT NULL DEFAULT (datetime('now')),
        completed_at TEXT,
        compact_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS session_events (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id  TEXT NOT NULL,
        type        TEXT NOT NULL,
        category    TEXT NOT NULL,
        priority    INTEGER NOT NULL DEFAULT 2,
        data        TEXT NOT NULL,
        created_at  TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (session_id) REFERENCES session_meta(session_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_events_session
        ON session_events (session_id);
      CREATE INDEX IF NOT EXISTS idx_events_session_type
        ON session_events (session_id, type);
    `);
  }

  // ── Session lifecycle ────────────────────────────────────

  /**
   * Find the latest open (non-completed) session for `projectDir`, or create
   * a new one. Returns the `session_id` string.
   *
   * Session IDs are `"<projectHash>-<isoTimestamp>"` for human readability.
   *
   * @param projectDir - Absolute project root path.
   */
  ensureSession(projectDir: string): string {
    const existing = this.db
      .prepare<[string], { session_id: string }>(
        `SELECT session_id FROM session_meta
         WHERE project_dir = ? AND completed_at IS NULL
         ORDER BY started_at DESC LIMIT 1`,
      )
      .get(projectDir);

    if (existing) return existing.session_id;

    const hash = createHash("sha256").update(projectDir).digest("hex").slice(0, 8);
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const rand = Math.random().toString(36).slice(2, 6);
    const sid = `${hash}-${ts}-${rand}`;

    this.db
      .prepare(
        `INSERT INTO session_meta (session_id, project_dir)
         VALUES (?, ?)`,
      )
      .run(sid, projectDir);

    return sid;
  }

  /**
   * Returns the `session_id` of the latest session for `projectDir`
   * (open or completed), or `null` when no sessions exist.
   *
   * @param projectDir - Absolute project root path.
   */
  getLatestSessionId(projectDir: string): string | null {
    const row = this.db
      .prepare<[string], { session_id: string }>(
        `SELECT session_id FROM session_meta
         WHERE project_dir = ?
         ORDER BY started_at DESC LIMIT 1`,
      )
      .get(projectDir);
    return row?.session_id ?? null;
  }

  /**
   * Returns `true` when the session is open (not yet completed).
   *
   * @param sessionId - The session ID to check.
   */
  isOpen(sessionId: string): boolean {
    const row = this.db
      .prepare<[string], { completed_at: string | null }>(
        `SELECT completed_at FROM session_meta WHERE session_id = ?`,
      )
      .get(sessionId);
    return row?.completed_at == null;
  }

  /**
   * Mark a session as completed.
   *
   * @param sessionId - The session ID to close.
   */
  closeSession(sessionId: string): void {
    this.db
      .prepare(
        `UPDATE session_meta SET completed_at = datetime('now')
         WHERE session_id = ?`,
      )
      .run(sessionId);
  }

  /**
   * Increment the context-compaction counter on a session.
   * Called when the agent reports a compaction event.
   *
   * @param sessionId - The session ID to update.
   */
  incrementCompactCount(sessionId: string): void {
    this.db
      .prepare(
        `UPDATE session_meta SET compact_count = compact_count + 1
         WHERE session_id = ?`,
      )
      .run(sessionId);
  }

  /**
   * Returns metadata for a session, or `null` when not found.
   *
   * @param sessionId - The session ID to look up.
   */
  getSessionMeta(sessionId: string): SessionMeta | null {
    return (
      this.db
        .prepare<[string], SessionMeta>(
          `SELECT session_id, project_dir, started_at, completed_at, compact_count
           FROM session_meta WHERE session_id = ?`,
        )
        .get(sessionId) ?? null
    );
  }

  // ── Event writes ─────────────────────────────────────────

  /**
   * Insert an event for `sessionId`.
   *
   * Deduplication: if the last `DEDUP_WINDOW` events for this session contain
   * an event with the same `type` and `data`, the insert is silently skipped.
   *
   * FIFO eviction: after insert, when the session exceeds `MAX_EVENTS` events,
   * the oldest excess rows are deleted.
   *
   * @param sessionId - Session to record the event under.
   * @param type      - Event type string, e.g. `"article_write"`.
   * @param category  - Category string, e.g. `"file"` or `"decision"`.
   * @param data      - Payload string (path, message, etc.).
   * @param priority  - Eviction priority (higher = evicted first). Default: 2.
   */
  addEvent(
    sessionId: string,
    type: string,
    category: string,
    data: string,
    priority = 2,
  ): void {
    // Dedup check within DEDUP_WINDOW
    const recent = this.db
      .prepare<[string, number], { type: string; data: string }>(
        `SELECT type, data FROM session_events
         WHERE session_id = ?
         ORDER BY id DESC LIMIT ?`,
      )
      .all(sessionId, DEDUP_WINDOW);

    const isDup = recent.some((r) => r.type === type && r.data === data);
    if (isDup) return;

    this.db
      .prepare(
        `INSERT INTO session_events (session_id, type, category, priority, data)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(sessionId, type, category, priority, data);

    // FIFO eviction
    const count = (
      this.db
        .prepare<[string], { c: number }>(
          `SELECT COUNT(*) as c FROM session_events WHERE session_id = ?`,
        )
        .get(sessionId)!
    ).c;

    if (count > MAX_EVENTS) {
      this.db
        .prepare(
          `DELETE FROM session_events WHERE id IN (
             SELECT id FROM session_events
             WHERE session_id = ?
             ORDER BY priority DESC, id ASC
             LIMIT ?
           )`,
        )
        .run(sessionId, count - MAX_EVENTS);
    }
  }

  // ── Event reads ──────────────────────────────────────────

  /**
   * Returns all events for a session in insertion order.
   *
   * @param sessionId - Session to query.
   * @param limit     - Max rows to return. Default: 10000.
   */
  getEvents(sessionId: string, limit = 10_000): StoredEvent[] {
    return this.db
      .prepare<[string, number], StoredEvent>(
        `SELECT id, session_id, type, category, priority, data, created_at
         FROM session_events WHERE session_id = ?
         ORDER BY id ASC LIMIT ?`,
      )
      .all(sessionId, limit);
  }

  /**
   * Returns events filtered by type.
   *
   * @param sessionId - Session to query.
   * @param type      - Event type to filter by.
   */
  getEventsByType(sessionId: string, type: string): StoredEvent[] {
    return this.db
      .prepare<[string, string], StoredEvent>(
        `SELECT id, session_id, type, category, priority, data, created_at
         FROM session_events WHERE session_id = ? AND type = ?
         ORDER BY id ASC`,
      )
      .all(sessionId, type);
  }

  /**
   * Returns the number of events stored for a session.
   *
   * @param sessionId - Session to count.
   */
  getEventCount(sessionId: string): number {
    return (
      this.db
        .prepare<[string], { c: number }>(
          `SELECT COUNT(*) as c FROM session_events WHERE session_id = ?`,
        )
        .get(sessionId)!
    ).c;
  }

  // ── Cleanup ──────────────────────────────────────────────

  /**
   * Close the underlying SQLite connection. Must be called when the
   * `WikiSessionDB` instance is no longer needed.
   */
  close(): void {
    this.db.close();
  }
}
