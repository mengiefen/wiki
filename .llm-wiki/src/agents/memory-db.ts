/**
 * AgentMemoryDB — SQLite store for cross-agent session history.
 *
 * Captures every interaction from Claude Code, Codex CLI, Gemini CLI, and
 * GitHub Copilot into a single local database so AI agents can recall what
 * they did in previous sessions — across tools and across days.
 *
 * Schema
 * ──────
 * `memory_sessions`  — One row per agent session (project, agent, timing, git).
 * `memory_events`    — One row per captured event (message, tool call, thinking).
 * `memory_fts`       — FTS5 virtual table kept in sync with memory_events via
 *                      INSERT/DELETE triggers.
 * `memory_watermarks`— One row per adapter — tracks last-processed file so
 *                      collect runs are incremental.
 *
 * Optional dependency
 * ───────────────────
 * `better-sqlite3` is an optional dep. Always guard with `hasSqlite()` before
 * constructing this class, or handle the thrown error at the call site.
 *
 * @example
 * ```typescript
 * import { hasSqlite } from "../lib/utils/sqlite-loader.js";
 * import { AgentMemoryDB } from "../agents/memory-db.js";
 *
 * if (!hasSqlite()) return; // graceful no-op
 * const db = new AgentMemoryDB("/path/to/.llm-wiki/agents/memory.db");
 * db.upsertSession({ id: "...", agent: "claude", ... });
 * db.close();
 * ```
 */

import { loadDatabase } from "../lib/utils/sqlite-loader.js";
import type { Database } from "../lib/utils/sqlite-loader.js";
import type {
  AgentName,
  EventKind,
  MemorySession,
  MemoryEvent,
  AdapterWatermark,
  FtsResult,
  ToolCallStat,
} from "./types.js";

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const MAX_CONTENT = 8_000;
const MAX_TOOL_FIELD = 4_000;

// ─────────────────────────────────────────────────────────────────────────────
// Schema
// ─────────────────────────────────────────────────────────────────────────────

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS memory_sessions (
  id           TEXT PRIMARY KEY,
  agent        TEXT NOT NULL,
  project_id   TEXT NOT NULL,
  project_path TEXT NOT NULL,
  started_at   INTEGER NOT NULL,
  ended_at     INTEGER,
  model        TEXT,
  git_sha      TEXT,
  git_branch   TEXT,
  first_prompt TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_proj
  ON memory_sessions (project_id, started_at DESC);

CREATE TABLE IF NOT EXISTS memory_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id  TEXT    NOT NULL REFERENCES memory_sessions(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  ts          INTEGER NOT NULL,
  kind        TEXT    NOT NULL,
  role        TEXT,
  content     TEXT,
  tool_name   TEXT,
  tool_input  TEXT,
  tool_output TEXT,
  thinking    TEXT
);

CREATE INDEX IF NOT EXISTS idx_events_session
  ON memory_events (session_id, seq);

CREATE INDEX IF NOT EXISTS idx_events_tool
  ON memory_events (tool_name)
  WHERE tool_name IS NOT NULL;

CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
  content,
  tool_name,
  thinking,
  session_id UNINDEXED,
  event_id   UNINDEXED,
  tokenize   = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS trg_events_ai
AFTER INSERT ON memory_events BEGIN
  INSERT INTO memory_fts (content, tool_name, thinking, session_id, event_id)
  VALUES (
    COALESCE(NEW.content,   ''),
    COALESCE(NEW.tool_name, ''),
    COALESCE(NEW.thinking,  ''),
    NEW.session_id,
    NEW.id
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_events_ad
AFTER DELETE ON memory_events BEGIN
  DELETE FROM memory_fts WHERE event_id = OLD.id;
END;

CREATE TABLE IF NOT EXISTS memory_watermarks (
  adapter     TEXT    PRIMARY KEY,
  last_file   TEXT    NOT NULL,
  last_offset INTEGER NOT NULL DEFAULT 0,
  updated_at  INTEGER NOT NULL
);
`;

// ─────────────────────────────────────────────────────────────────────────────
// Row shapes for prepared statements
// ─────────────────────────────────────────────────────────────────────────────

interface SessionRow {
  id: string;
  agent: string;
  project_id: string;
  project_path: string;
  started_at: number;
  ended_at: number | null;
  model: string | null;
  git_sha: string | null;
  git_branch: string | null;
  first_prompt: string | null;
}

interface WatermarkRow {
  adapter: string;
  last_file: string;
  last_offset: number;
  updated_at: number;
}

interface FtsRow {
  session_id: string;
  event_id: number;
  snippet: string;
  agent: string;
  ts: number;
  kind: string;
  tool_name: string | null;
  content: string | null;
  tool_input: string | null;
  tool_output: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// AgentMemoryDB
// ─────────────────────────────────────────────────────────────────────────────

export class AgentMemoryDB {
  private readonly db: Database;
  private closed = false;

  constructor(dbPath: string) {
    const db = loadDatabase(dbPath);
    if (!db) {
      throw new Error(
        "better-sqlite3 is not available. Check hasSqlite() before constructing AgentMemoryDB.",
      );
    }
    this.db = db;
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(SCHEMA);
  }

  // ── Sessions ──────────────────────────────────────────────────────────────

  /**
   * Returns true when a session with the given id exists in the database.
   *
   * @param id - Session identifier to look up.
   * @returns Whether the session exists.
   */
  sessionExists(id: string): boolean {
    const row = this.db
      .prepare<[string], { id: string }>("SELECT id FROM memory_sessions WHERE id = ?")
      .get(id);
    return row !== undefined;
  }

  /**
   * Inserts a session if it does not already exist. Idempotent — calling
   * this multiple times with the same id is safe.
   *
   * @param session - Session data to store.
   */
  upsertSession(session: MemorySession): void {
    this.db
      .prepare<[string, string, string, string, number, number | null, string | null, string | null, string | null, string | null]>(`
        INSERT OR IGNORE INTO memory_sessions
          (id, agent, project_id, project_path, started_at, ended_at, model, git_sha, git_branch, first_prompt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        session.id,
        session.agent,
        session.project_id,
        session.project_path,
        session.started_at,
        session.ended_at ?? null,
        session.model ?? null,
        session.git_sha ?? null,
        session.git_branch ?? null,
        session.first_prompt ? session.first_prompt.slice(0, 200) : null,
      );
  }

  /**
   * Updates the ended_at timestamp for an existing session.
   * Used by real-time hooks (e.g. Claude Code's Stop hook) to mark when
   * a session finishes without re-inserting all fields.
   *
   * @param sessionId - Session UUID to update.
   * @param endedAt   - Unix epoch ms timestamp for session end.
   */
  markSessionEnded(sessionId: string, endedAt: number): void {
    this.db
      .prepare<[number, string]>(
        "UPDATE memory_sessions SET ended_at = ? WHERE id = ?",
      )
      .run(endedAt, sessionId);
  }

  // ── Events ────────────────────────────────────────────────────────────────

  /**
   * Inserts a single memory event. Content fields are silently truncated to
   * prevent unbounded database growth. The FTS5 trigger fires automatically.
   *
   * @param event - Event data to store.
   * @returns The SQLite `lastInsertRowid` for the new row.
   */
  insertEvent(event: MemoryEvent): number {
    const result = this.db
      .prepare<[string, number, number, string, string | null, string | null, string | null, string | null, string | null, string | null]>(`
        INSERT INTO memory_events
          (session_id, seq, ts, kind, role, content, tool_name, tool_input, tool_output, thinking)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        event.session_id,
        event.seq,
        event.ts,
        event.kind,
        event.role ?? null,
        event.content ? event.content.slice(0, MAX_CONTENT) : null,
        event.tool_name ?? null,
        event.tool_input ? event.tool_input.slice(0, MAX_TOOL_FIELD) : null,
        event.tool_output ? event.tool_output.slice(0, MAX_TOOL_FIELD) : null,
        event.thinking ? event.thinking.slice(0, MAX_TOOL_FIELD) : null,
      );
    return Number(result.lastInsertRowid);
  }

  /**
   * Returns the next available seq number for a session.
   * Used by real-time hooks that append individual events incrementally.
   *
   * @param sessionId - Session UUID.
   * @returns Next integer seq (0-based; 0 when session has no events yet).
   */
  nextEventSeq(sessionId: string): number {
    const row = this.db
      .prepare<[string], { max_seq: number | null }>(
        "SELECT MAX(seq) AS max_seq FROM memory_events WHERE session_id = ?",
      )
      .get(sessionId);
    return row?.max_seq !== null && row?.max_seq !== undefined ? row.max_seq + 1 : 0;
  }

  // ── FTS5 search ───────────────────────────────────────────────────────────

  /**
   * Full-text search across all captured event content, tool names, and
   * thinking text. Uses FTS5 MATCH with unicode61 tokenizer.
   *
   * @param projectId - Filter results to this project.
   * @param query  - FTS5 query string (keywords, phrases, OR/AND operators).
   * @param limit  - Maximum number of results to return.
   * @returns Matching events with agent name, timestamp, snippet, and event fields.
   */
  searchFts(projectId: string, query: string, limit: number = 20): FtsResult[] {
    // Escape FTS5 special characters to prevent syntax errors on raw keywords
    const safeQuery = query.replace(/["*^]/g, " ").trim();
    if (!safeQuery) return [];

    const rows = this.db
      .prepare<[string, string, number], FtsRow>(`
        SELECT
          f.session_id,
          CAST(f.event_id AS INTEGER)  AS event_id,
          snippet(memory_fts, 0, '>>', '<<', '...', 10) AS snippet,
          s.agent,
          e.ts,
          e.kind,
          e.tool_name,
          e.content,
          e.tool_input,
          e.tool_output
        FROM memory_fts f
        JOIN memory_sessions s ON s.id = f.session_id
        JOIN memory_events   e ON e.id = f.event_id
        WHERE memory_fts MATCH ?
          AND s.project_id = ?
        ORDER BY e.ts DESC
        LIMIT ?
      `)
      .all(safeQuery, projectId, limit);

    return rows.map((r: FtsRow) => ({
      session_id: r.session_id,
      event_id: r.event_id,
      snippet: r.snippet,
      agent: r.agent as AgentName,
      ts: r.ts,
      kind: r.kind,
      tool_name: r.tool_name ?? undefined,
      content: r.content ?? undefined,
      tool_input: r.tool_input ?? undefined,
      tool_output: r.tool_output ?? undefined,
    }));
  }

  // ── Watermarks ────────────────────────────────────────────────────────────

  /**
   * Retrieves the current ingest watermark for the given adapter.
   *
   * @param adapter - Agent adapter name.
   * @returns The watermark, or null if none has been set.
   */
  getWatermark(adapter: AgentName): AdapterWatermark | null {
    const row = this.db
      .prepare<[string], WatermarkRow>(
        "SELECT adapter, last_file, last_offset, updated_at FROM memory_watermarks WHERE adapter = ?",
      )
      .get(adapter);

    if (!row) return null;
    return {
      adapter: row.adapter as AgentName,
      last_file: row.last_file,
      last_offset: row.last_offset,
      updated_at: row.updated_at,
    };
  }

  /**
   * Inserts or replaces the watermark for an adapter.
   *
   * @param watermark - Watermark data to store.
   */
  upsertWatermark(watermark: AdapterWatermark): void {
    this.db
      .prepare<[string, string, number, number]>(`
        INSERT OR REPLACE INTO memory_watermarks (adapter, last_file, last_offset, updated_at)
        VALUES (?, ?, ?, ?)
      `)
      .run(
        watermark.adapter,
        watermark.last_file,
        watermark.last_offset,
        watermark.updated_at,
      );
  }

  // ── Query helpers ─────────────────────────────────────────────────────────

  /**
   * Returns all events for a session ordered by seq ASC.
   *
   * @param sessionId - Session UUID.
   * @returns Array of MemoryEvent objects.
   */
  eventsForSession(sessionId: string): MemoryEvent[] {
    interface Row {
      session_id: string; seq: number; ts: number; kind: string;
      role: string | null; content: string | null; tool_name: string | null;
      tool_input: string | null; tool_output: string | null; thinking: string | null;
    }
    const rows = this.db
      .prepare<[string], Row>(`
        SELECT session_id, seq, ts, kind, role, content,
               tool_name, tool_input, tool_output, thinking
        FROM memory_events
        WHERE session_id = ?
        ORDER BY seq ASC
      `)
      .all(sessionId);

    return rows.map((r: Row) => ({
      session_id: r.session_id,
      seq: r.seq,
      ts: r.ts,
      kind: r.kind as EventKind,
      role: r.role ?? undefined,
      content: r.content ?? undefined,
      tool_name: r.tool_name ?? undefined,
      tool_input: r.tool_input ?? undefined,
      tool_output: r.tool_output ?? undefined,
      thinking: r.thinking ?? undefined,
    }));
  }

  /**
   * Returns sessions for a project ordered by started_at DESC.
   *
   * @param projectId - Project identifier from MemoryConfig.
   * @param limit     - Maximum rows to return.
   * @returns Array of MemorySession objects.
   */
  recentSessions(projectId: string, limit: number): MemorySession[] {
    interface Row {
      id: string; agent: string; project_id: string; project_path: string;
      started_at: number; ended_at: number | null; model: string | null;
      git_sha: string | null; git_branch: string | null; first_prompt: string | null;
    }
    const rows = this.db
      .prepare<[string, number], Row>(`
        SELECT id, agent, project_id, project_path, started_at, ended_at,
               model, git_sha, git_branch, first_prompt
        FROM memory_sessions
        WHERE project_id = ?
        ORDER BY started_at DESC
        LIMIT ?
      `)
      .all(projectId, limit);

    return rows.map((r: Row) => ({
      id: r.id,
      agent: r.agent as AgentName,
      project_id: r.project_id,
      project_path: r.project_path,
      started_at: r.started_at,
      ended_at: r.ended_at ?? undefined,
      model: r.model ?? undefined,
      git_sha: r.git_sha ?? undefined,
      git_branch: r.git_branch ?? undefined,
      first_prompt: r.first_prompt ?? undefined,
    }));
  }

  /**
   * Returns the most frequently called tools for a project.
   *
   * @param projectId - Project identifier.
   * @param limit     - Maximum rows to return.
   * @returns ToolCallStat array sorted by count DESC.
   */
  topToolCalls(projectId: string, limit: number): ToolCallStat[] {
    interface Row {
      tool_name: string;
      count: number;
      last_used: number;
      sample_input: string | null;
    }
    const rows = this.db
      .prepare<[string, number], Row>(`
        SELECT
          e.tool_name,
          COUNT(*)          AS count,
          MAX(e.ts)         AS last_used,
          MIN(e.tool_input) AS sample_input
        FROM memory_events e
        JOIN memory_sessions s ON s.id = e.session_id
        WHERE s.project_id = ?
          AND e.kind = 'tool_call'
          AND e.tool_name IS NOT NULL
        GROUP BY e.tool_name
        ORDER BY count DESC
        LIMIT ?
      `)
      .all(projectId, limit);

    return rows.map((r: Row) => ({
      tool_name: r.tool_name,
      count: r.count,
      last_used: r.last_used,
      sample_input: r.sample_input ?? undefined,
    }));
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  /**
   * Closes the underlying SQLite database connection. Safe to call multiple
   * times — subsequent calls are no-ops.
   */
  close(): void {
    if (!this.closed) {
      this.db.close();
      this.closed = true;
    }
  }
}
