/**
 * CompileSession — Thin wrapper around WikiSessionDB for compile-run
 * event tracking and XML resume snapshot generation.
 *
 * Provides a clean, high-level API for `scripts/compile.ts` to record
 * progress without touching SQLite internals. When `better-sqlite3` is not
 * installed, `CompileSession.start()` returns a no-op stub so the compile
 * run continues unaffected.
 *
 * Session lifecycle
 * ─────────────────
 * 1. Call `CompileSession.start(wikiRoot)` before the compile loop.
 * 2. Call `session.recordArticle(path, status)` for each article.
 * 3. Call `session.recordDecision(text)` for architectural choices.
 * 4. Call `session.recordError(message)` for failures.
 * 5. Call `session.complete()` after the full compile finishes.
 * 6. Call `session.snapshot()` at any point to get the XML resume block.
 *
 * Resume XML
 * ──────────
 * The XML produced by `snapshot()` follows the context-mode
 * `<session_resume>` format and is designed to be injected into
 * `additionalContext` on provider session start after a compaction event.
 *
 * @example
 * ```typescript
 * const session = await CompileSession.start(wikiRoot);
 *
 * for (const article of articles) {
 *   try {
 *     await writeArticle(article);
 *     session.recordArticle(article.path, "written");
 *   } catch (err) {
 *     session.recordError(String(err));
 *     session.recordArticle(article.path, "error");
 *   }
 * }
 *
 * session.complete();
 * ```
 */

import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { hasSqlite } from "./utils/sqlite-loader.js";
import { WikiSessionDB } from "./utils/session-db.js";
import { buildResumeSnapshot } from "./utils/session-snapshot.js";
import type { BuildSnapshotOpts } from "./utils/session-snapshot.js";

// ─────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────

/** Article processing result. */
export type ArticleStatus = "written" | "skipped" | "error";

// ─────────────────────────────────────────────────────────
// Database filename
// ─────────────────────────────────────────────────────────

/** Name of the SQLite database file inside `wikiRoot`. */
export const SESSION_DB_FILENAME = ".llm-wiki-session.db";

// ─────────────────────────────────────────────────────────
// CompileSession
// ─────────────────────────────────────────────────────────

/** Abstract compile session — real or no-op stub. */
export interface ICompileSession {
  /**
   * Record an article as written, skipped, or errored.
   *
   * @param path   - Relative path to the article file.
   * @param status - Processing result.
   */
  recordArticle(path: string, status: ArticleStatus): void;

  /**
   * Record an architectural decision made during this compile run.
   *
   * @param text - Human-readable decision description.
   */
  recordDecision(text: string): void;

  /**
   * Record a compile error.
   *
   * @param message - Error message or description.
   */
  recordError(message: string): void;

  /**
   * Build and return an XML resume snapshot for this session.
   *
   * Returns an empty string when SQLite is unavailable.
   *
   * @param opts - Optional snapshot configuration (compactCount, searchTool).
   */
  snapshot(opts?: BuildSnapshotOpts): string;

  /**
   * Mark this compile session as complete. Call after the compile loop exits.
   */
  complete(): void;
}

// ─────────────────────────────────────────────────────────
// Real implementation
// ─────────────────────────────────────────────────────────

class RealCompileSession implements ICompileSession {
  private readonly db: WikiSessionDB;
  private readonly sessionId: string;

  constructor(db: WikiSessionDB, sessionId: string) {
    this.db = db;
    this.sessionId = sessionId;
  }

  recordArticle(path: string, status: ArticleStatus): void {
    const type =
      status === "written" ? "article_write"
      : status === "error" ? "article_error"
      : "article_skip";
    const priority =
      status === "error" ? 1   // errors: evict last
      : status === "written" ? 2
      : 3;                      // skips: evict first
    this.db.addEvent(this.sessionId, type, "article", path, priority);
  }

  recordDecision(text: string): void {
    this.db.addEvent(this.sessionId, "decision", "decision", text, 1);
  }

  recordError(message: string): void {
    this.db.addEvent(this.sessionId, "article_error", "error", message, 1);
  }

  snapshot(opts?: BuildSnapshotOpts): string {
    const meta = this.db.getSessionMeta(this.sessionId);
    const events = this.db.getEvents(this.sessionId);
    return buildResumeSnapshot(events, {
      compactCount: meta?.compact_count ?? 1,
      searchTool: opts?.searchTool ?? "llm-wiki-query",
      ...opts,
    });
  }

  complete(): void {
    this.db.closeSession(this.sessionId);
    this.db.close();
  }
}

// ─────────────────────────────────────────────────────────
// No-op stub (when better-sqlite3 is absent)
// ─────────────────────────────────────────────────────────

class NoopCompileSession implements ICompileSession {
  recordArticle(_path: string, _status: ArticleStatus): void {}
  recordDecision(_text: string): void {}
  recordError(_message: string): void {}
  snapshot(_opts?: BuildSnapshotOpts): string { return ""; }
  complete(): void {}
}

// ─────────────────────────────────────────────────────────
// Factory
// ─────────────────────────────────────────────────────────

/**
 * Create or resume a compile session for `wikiRoot`.
 *
 * When `better-sqlite3` is not installed, returns a no-op stub so
 * compile runs are unaffected. Check `session.snapshot()` to detect
 * whether persistence is active (returns `""` for the no-op stub).
 *
 * The session database is stored at `<wikiRoot>/.llm-wiki-session.db`.
 *
 * @param wikiRoot - Absolute path to the wiki root directory.
 * @returns A live or no-op `ICompileSession` instance.
 */
export async function startCompileSession(wikiRoot: string): Promise<ICompileSession> {
  if (!hasSqlite()) return new NoopCompileSession();

  try {
    mkdirSync(wikiRoot, { recursive: true });
    const dbPath = join(wikiRoot, SESSION_DB_FILENAME);
    const db = new WikiSessionDB(dbPath);
    const sessionId = db.ensureSession(wikiRoot);
    return new RealCompileSession(db, sessionId);
  } catch {
    // Native module failed to open — degrade gracefully
    return new NoopCompileSession();
  }
}

/**
 * Read the latest resume snapshot for `wikiRoot` without starting a new
 * session. Returns `""` when no prior session exists or SQLite is absent.
 *
 * Used by the `--resume` CLI flag to print snapshot XML to stdout.
 *
 * @param wikiRoot - Absolute path to the wiki root directory.
 * @param opts     - Optional snapshot configuration.
 */
export async function readResumeSnapshot(
  wikiRoot: string,
  opts?: BuildSnapshotOpts,
): Promise<string> {
  if (!hasSqlite()) return "";

  try {
    const dbPath = join(wikiRoot, SESSION_DB_FILENAME);
    const db = new WikiSessionDB(dbPath);
    const sid = db.getLatestSessionId(wikiRoot);
    if (!sid) {
      db.close();
      return "";
    }
    const meta = db.getSessionMeta(sid);
    const events = db.getEvents(sid);
    db.close();
    return buildResumeSnapshot(events, {
      compactCount: meta?.compact_count ?? 1,
      searchTool: "llm-wiki-query",
      ...opts,
    });
  } catch {
    return "";
  }
}
