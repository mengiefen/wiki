/**
 * context.ts — Builds the <agent_memory> XML block injected at session start.
 *
 * The XML block is prepended to every new Copilot session so the agent
 * immediately knows: which sessions ran recently, which tools were used most,
 * and how to query the full history.
 *
 * Format:
 * ```xml
 * <agent_memory project="cdd-agent" generated="2026-05-08T10:00:00.000Z">
 *   <recent_sessions count="3">
 *     <session agent="claude" id="..." started="..." branch="main">
 *       Refactor auth module
 *     </session>
 *   </recent_sessions>
 *   <top_tool_calls>
 *     <tool name="Edit" count="47" last="2026-05-07" sample="app/auth.ts"/>
 *   </top_tool_calls>
 *   <hint>Run npm run memory:query in .llm-wiki/ for full history search.</hint>
 * </agent_memory>
 * ```
 */

import type { AgentMemoryDB } from "./memory-db.js";
import type { MemoryConfig } from "./types.js";
import { recentSessions, topToolCalls } from "./query.js";

// ─────────────────────────────────────────────────────────────────────────────
// Options
// ─────────────────────────────────────────────────────────────────────────────

export interface BuildContextOptions {
  /** Max sessions to include (default 5). */
  sessionLimit?: number;
  /** Max tool call stats to include (default 10). */
  toolLimit?: number;
  /** Hard cap on total XML character count (default 3000). */
  maxChars?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// XML escaping
// ─────────────────────────────────────────────────────────────────────────────

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// ─────────────────────────────────────────────────────────────────────────────
// buildMemoryContext
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Builds an XML context block summarising recent agent memory for the project.
 * Returns null when no sessions exist (no point adding an empty block).
 *
 * @param db      - Open AgentMemoryDB instance.
 * @param config  - Project identity from the .harness file.
 * @param opts    - Optional limits and caps.
 * @returns XML string (capped at maxChars), or null when the DB is empty.
 */
export function buildMemoryContext(
  db: AgentMemoryDB,
  config: MemoryConfig,
  opts: BuildContextOptions = {},
): string | null {
  const sessionLimit = opts.sessionLimit ?? 5;
  const toolLimit = opts.toolLimit ?? 10;
  const maxChars = opts.maxChars ?? 3_000;

  const sessions = recentSessions(db, config.project_id, sessionLimit);
  if (sessions.length === 0) return null;

  const tools = topToolCalls(db, config.project_id, toolLimit);
  const generated = new Date().toISOString();

  // ── Build XML pieces ───────────────────────────────────────────────────────

  const sessionLines = sessions.map((s) => {
    const attrs = [
      `agent="${xmlEscape(s.agent)}"`,
      `id="${xmlEscape(s.id.slice(0, 12))}"`,
      `started="${new Date(s.started_at).toISOString()}"`,
      s.git_branch ? `branch="${xmlEscape(s.git_branch)}"` : "",
      s.model ? `model="${xmlEscape(s.model)}"` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const body = s.first_prompt ? xmlEscape(s.first_prompt.slice(0, 100)) : "";
    return `    <session ${attrs}>${body}</session>`;
  });

  const toolLines = tools.map((t) => {
    const last = new Date(t.last_used).toISOString().slice(0, 10);
    const sample = t.sample_input
      ? ` sample="${xmlEscape(t.sample_input.slice(0, 60))}"`
      : "";
    return `    <tool name="${xmlEscape(t.tool_name)}" count="${t.count}" last="${last}"${sample}/>`;
  });

  const sessionsBlock = [
    `  <recent_sessions count="${sessions.length}">`,
    ...sessionLines,
    `  </recent_sessions>`,
  ].join("\n");

  const toolsBlock =
    toolLines.length > 0
      ? [`  <top_tool_calls>`, ...toolLines, `  </top_tool_calls>`].join("\n")
      : "";

  const hint = `  <hint>Run npm run memory:query in .llm-wiki/ for full history search.</hint>`;

  const parts = [
    `<agent_memory project="${xmlEscape(config.project_id)}" generated="${generated}">`,
    sessionsBlock,
    ...(toolsBlock ? [toolsBlock] : []),
    hint,
    `</agent_memory>`,
  ];

  let xml = parts.join("\n");

  // ── Apply maxChars cap ─────────────────────────────────────────────────────
  if (xml.length > maxChars) {
    // Trim sessions one by one until we fit
    let trimmedSessions = [...sessions];
    while (xml.length > maxChars && trimmedSessions.length > 1) {
      trimmedSessions = trimmedSessions.slice(0, -1);
      const trimmedLines = trimmedSessions.map((s) => {
        const attrs = [
          `agent="${xmlEscape(s.agent)}"`,
          `id="${xmlEscape(s.id.slice(0, 12))}"`,
          `started="${new Date(s.started_at).toISOString()}"`,
          s.git_branch ? `branch="${xmlEscape(s.git_branch)}"` : "",
        ]
          .filter(Boolean)
          .join(" ");
        const body = s.first_prompt ? xmlEscape(s.first_prompt.slice(0, 100)) : "";
        return `    <session ${attrs}>${body}</session>`;
      });

      const trimmedBlock = [
        `  <recent_sessions count="${trimmedSessions.length}">`,
        ...trimmedLines,
        `  </recent_sessions>`,
      ].join("\n");

      const rebuild = [
        `<agent_memory project="${xmlEscape(config.project_id)}" generated="${generated}">`,
        trimmedBlock,
        ...(toolsBlock ? [toolsBlock] : []),
        hint,
        `</agent_memory>`,
      ].join("\n");

      xml = rebuild;
    }

    // Hard truncate as last resort
    if (xml.length > maxChars) {
      xml = xml.slice(0, maxChars);
    }
  }

  return xml;
}
