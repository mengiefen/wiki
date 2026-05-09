/**
 * session-snapshot — Converts stored session events into a reference-based
 * XML resume snapshot.
 *
 * Ported and adapted from context-mode (mksglu/context-mode
 * src/session/snapshot.ts). Pure functions only — no database access, no
 * file system, no side effects.
 *
 * The output XML is injected into an agent's context after a compact event
 * to restore session awareness. Each section contains a human-readable
 * summary plus a runnable search tool call for full details. Zero
 * truncation — full data lives in `WikiSessionDB`; the snapshot is a table
 * of contents.
 *
 * .llm-wiki additions
 * ───────────────────
 * - `article` category (type: `article_write`, `article_skip`, `article_error`)
 *   — treated identically to context-mode's `file` category but labelled
 *   "articles" in the XML for clarity.
 * - `compile` category (type: `compile_task`) — surfaces pending compile
 *   work the same way context-mode's `task` category surfaces agent tasks.
 *
 * XML compatibility note
 * ──────────────────────
 * The outer envelope (`<session_resume … >`) and all section tag names
 * match context-mode exactly so the same resume-prompt instructions work
 * across both tools.
 *
 * @example
 * ```typescript
 * import { buildResumeSnapshot } from "./session-snapshot.js";
 * import type { StoredEvent } from "./session-snapshot.js";
 *
 * const events: StoredEvent[] = db.getEvents(sessionId);
 * const xml = buildResumeSnapshot(events, { searchTool: "llm-wiki-query" });
 * // inject `xml` into additionalContext
 * ```
 */

import { escapeXML } from "./truncate.js";

// ─────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────

/**
 * Minimal event shape accepted by the snapshot builder. Compatible with
 * `WikiSessionDB.StoredEvent` and with context-mode's `StoredEvent`.
 */
export interface StoredEvent {
  type: string;
  category: string;
  data: string;
  priority: number;
  created_at?: string;
}

export interface BuildSnapshotOpts {
  /**
   * How many context compactions have occurred in this session.
   * Surfaced in the XML header for diagnostics. Default: 1.
   */
  compactCount?: number;
  /**
   * Platform-specific search tool name to embed in runnable tool calls.
   * Default: `"llm-wiki-query"`.
   */
  searchTool?: string;
}

// ─────────────────────────────────────────────────────────
// Internal helpers
// ─────────────────────────────────────────────────────────

const MAX_ACTIVE_FILES = 10;

/**
 * Pick up to `maxQueries` representative phrases from a list of strings,
 * capped at 80 chars each, for BM25 search queries.
 */
function buildQueries(items: string[], maxQueries = 4): string[] {
  const unique = [...new Set(items.filter((s) => s.length > 0))];
  return unique.slice(0, maxQueries).map((s) => (s.length > 80 ? s.slice(0, 80) : s));
}

/** Format a runnable tool call block for embedding inside an XML section. */
function toolCall(toolName: string, queries: string[]): string {
  if (queries.length === 0) return "";
  const escaped = queries.map((q) => `"${escapeXML(q)}"`).join(", ");
  return (
    `\n    For full details:\n    ${escapeXML(toolName)}(\n` +
    `      queries: [${escaped}],\n` +
    `      source: "session-events"\n    )`
  );
}

// ─────────────────────────────────────────────────────────
// Section builders
// ─────────────────────────────────────────────────────────

/** `<files>` section — per-file read/write/edit operation counts. */
function buildFilesSection(fileEvents: StoredEvent[], searchTool: string): string {
  if (fileEvents.length === 0) return "";

  const fileMap = new Map<string, { ops: Map<string, number> }>();
  for (const ev of fileEvents) {
    const path = ev.data;
    let entry = fileMap.get(path);
    if (!entry) {
      entry = { ops: new Map() };
      fileMap.set(path, entry);
    }
    const op =
      ev.type === "file_write" || ev.type === "article_write" ? "write"
      : ev.type === "file_read" ? "read"
      : ev.type === "file_edit" ? "edit"
      : ev.type === "article_skip" ? "skip"
      : ev.type === "article_error" ? "error"
      : ev.type;
    entry.ops.set(op, (entry.ops.get(op) ?? 0) + 1);
  }

  const entries = Array.from(fileMap.entries());
  const limited = entries.slice(-MAX_ACTIVE_FILES);

  const summaryLines: string[] = [];
  const queryTerms: string[] = [];

  for (const [path, { ops }] of limited) {
    const opsStr = Array.from(ops.entries())
      .map(([k, v]) => `${k}×${v}`)
      .join(", ");
    const fileName = path.split("/").pop() ?? path;
    summaryLines.push(`    ${escapeXML(fileName)} (${escapeXML(opsStr)})`);
    queryTerms.push(`${fileName} ${Array.from(ops.keys()).join(" ")}`);
  }

  const queries = buildQueries(queryTerms);
  return [
    `  <files count="${fileMap.size}">`,
    ...summaryLines,
    toolCall(searchTool, queries),
    `  </files>`,
  ].join("\n");
}

/** `<errors>` section — all error events. */
function buildErrorsSection(errorEvents: StoredEvent[], searchTool: string): string {
  if (errorEvents.length === 0) return "";

  const summaryLines = errorEvents.map((ev) => `    ${escapeXML(ev.data)}`);
  const queries = buildQueries(errorEvents.map((ev) => ev.data));
  return [
    `  <errors count="${errorEvents.length}">`,
    ...summaryLines,
    toolCall(searchTool, queries),
    `  </errors>`,
  ].join("\n");
}

/** `<decisions>` section — deduplicated decision events. */
function buildDecisionsSection(decisionEvents: StoredEvent[], searchTool: string): string {
  if (decisionEvents.length === 0) return "";

  const seen = new Set<string>();
  const summaryLines: string[] = [];
  const queryTerms: string[] = [];

  for (const ev of decisionEvents) {
    if (seen.has(ev.data)) continue;
    seen.add(ev.data);
    summaryLines.push(`    ${escapeXML(ev.data)}`);
    queryTerms.push(ev.data);
  }

  if (summaryLines.length === 0) return "";

  const queries = buildQueries(queryTerms);
  return [
    `  <decisions count="${summaryLines.length}">`,
    ...summaryLines,
    toolCall(searchTool, queries),
    `  </decisions>`,
  ].join("\n");
}

/** `<rules>` section — deduplicated rule events. */
function buildRulesSection(ruleEvents: StoredEvent[], searchTool: string): string {
  if (ruleEvents.length === 0) return "";

  const seen = new Set<string>();
  const summaryLines: string[] = [];
  const queryTerms: string[] = [];

  for (const ev of ruleEvents) {
    if (seen.has(ev.data)) continue;
    seen.add(ev.data);
    summaryLines.push(`    ${escapeXML(ev.data)}`);
    queryTerms.push(ev.data);
  }

  if (summaryLines.length === 0) return "";

  const queries = buildQueries(queryTerms);
  return [
    `  <rules count="${summaryLines.length}">`,
    ...summaryLines,
    toolCall(searchTool, queries),
    `  </rules>`,
  ].join("\n");
}

/** `<task_state>` section — pending compile tasks. */
function buildTaskSection(taskEvents: StoredEvent[], searchTool: string): string {
  if (taskEvents.length === 0) return "";

  const creates: string[] = [];
  const updates: Record<string, string> = {};

  for (const ev of taskEvents) {
    try {
      const parsed = JSON.parse(ev.data) as Record<string, unknown>;
      if (typeof parsed.subject === "string") {
        creates.push(parsed.subject);
      } else if (typeof parsed.taskId === "string" && typeof parsed.status === "string") {
        updates[parsed.taskId] = parsed.status;
      }
    } catch {
      // Not JSON — treat as plain task subject
      creates.push(ev.data);
    }
  }

  if (creates.length === 0) return "";

  const DONE = new Set(["completed", "deleted", "failed", "written", "skipped"]);
  const sortedIds = Object.keys(updates).sort((a, b) => Number(a) - Number(b));

  const pending: string[] = [];
  for (let i = 0; i < creates.length; i++) {
    const matchedId = sortedIds[i];
    const status = matchedId ? (updates[matchedId] ?? "pending") : "pending";
    if (!DONE.has(status)) pending.push(creates[i]);
  }

  if (pending.length === 0) return "";

  const queryTerms = creates.slice(0, 4);
  const queries = buildQueries(queryTerms);
  const lines = pending.map((t) => `    [pending] ${escapeXML(t)}`);

  return [
    `  <task_state count="${pending.length}">`,
    ...lines,
    toolCall(searchTool, queries),
    `  </task_state>`,
  ].join("\n");
}

// ─────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────

/**
 * Build a reference-based XML resume snapshot from stored session events.
 *
 * Algorithm:
 * 1. Group events by category.
 * 2. For each non-empty category, build a summary section with a runnable
 *    search tool call containing exact queries for full details.
 * 3. Assemble all non-empty sections — no priority dropping, no byte budget.
 *
 * The resulting XML is designed to be injected into `additionalContext`
 * when an agent session starts after a context compaction event.
 *
 * @param events - Array of stored events, typically from `WikiSessionDB.getEvents()`.
 * @param opts   - Optional snapshot configuration.
 * @returns XML string — empty `<session_resume>` envelope when no events.
 */
export function buildResumeSnapshot(
  events: StoredEvent[],
  opts?: BuildSnapshotOpts,
): string {
  const compactCount = opts?.compactCount ?? 1;
  const searchTool = opts?.searchTool ?? "llm-wiki-query";
  const now = new Date().toISOString();

  // Group events by category
  const fileEvents: StoredEvent[] = [];
  const taskEvents: StoredEvent[] = [];
  const ruleEvents: StoredEvent[] = [];
  const decisionEvents: StoredEvent[] = [];
  const errorEvents: StoredEvent[] = [];

  for (const ev of events) {
    switch (ev.category) {
      case "file":
      case "article": // .llm-wiki-specific
        fileEvents.push(ev);
        break;
      case "task":
      case "compile": // .llm-wiki-specific
        taskEvents.push(ev);
        break;
      case "rule":
        ruleEvents.push(ev);
        break;
      case "decision":
        decisionEvents.push(ev);
        break;
      case "error":
        errorEvents.push(ev);
        break;
    }
  }

  // Build sections
  const sections: string[] = [];

  sections.push(`  <how_to_search>
  Each section below summarises prior work in this compile session.
  For FULL DETAILS, run the exact tool call shown under each section.
  Do NOT ask the user to re-explain prior work. Search first.
  Do NOT invent your own queries — use the ones provided.
  </how_to_search>`);

  const files = buildFilesSection(fileEvents, searchTool);
  if (files) sections.push(files);

  const errors = buildErrorsSection(errorEvents, searchTool);
  if (errors) sections.push(errors);

  const decisions = buildDecisionsSection(decisionEvents, searchTool);
  if (decisions) sections.push(decisions);

  const rules = buildRulesSection(ruleEvents, searchTool);
  if (rules) sections.push(rules);

  const tasks = buildTaskSection(taskEvents, searchTool);
  if (tasks) sections.push(tasks);

  const header = `<session_resume events="${events.length}" compact_count="${compactCount}" generated_at="${now}">`;
  const footer = `</session_resume>`;
  const body = sections.join("\n\n");

  return body ? `${header}\n\n${body}\n\n${footer}` : `${header}\n${footer}`;
}
