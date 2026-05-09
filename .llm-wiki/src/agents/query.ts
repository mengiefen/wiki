/**
 * query.ts — Read-side query functions for AgentMemoryDB.
 *
 * Used by the context builder (context.ts), CLI scripts, and session-start
 * handler to surface relevant history to AI agents.
 */

import type { AgentMemoryDB } from "./memory-db.js";
import type { MemoryConfig, MemorySession, FtsResult, ToolCallStat } from "./types.js";

// ─────────────────────────────────────────────────────────────────────────────
// FTS5 keyword search
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Full-text search across all captured event content, tool names, and
 * thinking text using FTS5 MATCH.
 *
 * @param db     - Open AgentMemoryDB instance.
 * @param query  - Keywords, phrases, or FTS5 operators (AND / OR / NOT / "phrase").
 * @param limit  - Maximum results to return (default 20).
 * @returns Matching events ordered by most-recent first.
 */
export function searchFts(
  db: AgentMemoryDB,
  projectId: string,
  query: string,
  limit = 20,
): FtsResult[] {
  return db.searchFts(projectId, query, limit);
}

// ─────────────────────────────────────────────────────────────────────────────
// Recent sessions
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

/**
 * Returns the most recent sessions for the given project, newest first.
 *
 * @param db        - Open AgentMemoryDB instance.
 * @param projectId - Project identifier from MemoryConfig.
 * @param limit     - Maximum sessions to return (default 10).
 * @returns Sessions ordered by started_at DESC.
 */
export function recentSessions(
  db: AgentMemoryDB,
  projectId: string,
  limit = 10,
): MemorySession[] {
  // Access internal db — expose via a public method on AgentMemoryDB
  // that returns raw sessions. We call the exported helper instead.
  return db.recentSessions(projectId, limit);
}

// ─────────────────────────────────────────────────────────────────────────────
// Top tool calls
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns the most-used tools across all sessions for the given project.
 *
 * @param db        - Open AgentMemoryDB instance.
 * @param projectId - Project identifier.
 * @param limit     - Maximum tools to return (default 15).
 * @returns Tools sorted by count descending.
 */
export function topToolCalls(
  db: AgentMemoryDB,
  projectId: string,
  limit = 15,
): ToolCallStat[] {
  return db.topToolCalls(projectId, limit);
}
