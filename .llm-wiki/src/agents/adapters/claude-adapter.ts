/**
 * claude-adapter — Ingests Claude Code session JSONL files into AgentMemoryDB.
 *
 * Claude Code stores sessions at:
 *   ~/.claude/projects/<hash>/<uuid>.jsonl
 *
 * where <hash> is the absolute project path with "/" replaced by "-".
 *
 * Each line is a JSON object with a `type` field:
 *   - "user"      → user message (content[].type = "text")
 *   - "assistant" → assistant response (content[] may contain text, tool_use,
 *                   tool_result, thinking blocks)
 *   - Other types (attachment, queue-operation, etc.) are skipped.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { homedir } from "node:os";
import type { AgentMemoryDB } from "../memory-db.js";
import type { MemoryConfig, MemoryIngestResult, MemorySession } from "../types.js";

// ─────────────────────────────────────────────────────────────────────────────
// Internal JSONL types (Claude Code's native format)
// ─────────────────────────────────────────────────────────────────────────────

type ContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: unknown }
  | { type: "thinking"; thinking: string }
  | { type: string; [key: string]: unknown };

interface ClaudeLine {
  type: string;
  uuid?: string;
  sessionId?: string;
  parentUuid?: string;
  timestamp?: string;
  cwd?: string;
  gitBranch?: string;
  message?: {
    role?: string;
    content?: ContentBlock[] | string;
    model?: string;
  };
}

const SKIP_TYPES = new Set([
  "attachment",
  "queue-operation",
  "permission-mode",
  "file-history-snapshot",
  "last-prompt",
  "system",
]);

// ─────────────────────────────────────────────────────────────────────────────
// Path helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Compute the ~/.claude/projects/<hash> directory for a given project path. */
export function claudeProjectDir(projectPath: string): string {
  const hash = projectPath.replace(/\//g, "-");
  return join(homedir(), ".claude", "projects", hash);
}

// ─────────────────────────────────────────────────────────────────────────────
// Main ingest function
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ingests all new Claude Code JSONL session files into the memory database.
 *
 * @param db          - Open AgentMemoryDB instance.
 * @param config      - Project identity from the .harness file.
 * @param projectPath - Absolute path to the project root.
 * @returns Ingest summary.
 */
export function ingestClaude(
  db: AgentMemoryDB,
  config: MemoryConfig,
  projectPath: string,
): MemoryIngestResult {
  let sessions_added = 0;
  let events_added = 0;
  let skipped = 0;

  const projectDir = claudeProjectDir(projectPath);
  if (!existsSync(projectDir)) {
    return { adapter: "claude", sessions_added, events_added, skipped };
  }

  let files: string[];
  try {
    files = readdirSync(projectDir)
      .filter((f) => f.endsWith(".jsonl"))
      .sort(); // lexicographic = chronological (UUID v4 ordering acceptable here)
  } catch {
    return { adapter: "claude", sessions_added, events_added, skipped, error: `Cannot read ${projectDir}` };
  }

  const watermark = db.getWatermark("claude");
  const lastFile = watermark?.last_file ?? "";

  for (const filename of files) {
    if (filename <= lastFile) {
      skipped++;
      continue;
    }

    const filePath = join(projectDir, filename);
    let lines: string[];
    try {
      lines = readFileSync(filePath, "utf8").split("\n").filter(Boolean);
    } catch {
      continue;
    }

    let sessionId: string | null = null;
    let seq = 0;

    for (const raw of lines) {
      let line: ClaudeLine;
      try {
        line = JSON.parse(raw) as ClaudeLine;
      } catch {
        continue;
      }

      if (SKIP_TYPES.has(line.type)) continue;

      const ts = line.timestamp ? new Date(line.timestamp).getTime() : Date.now();

      // ── Bootstrap session from first meaningful line ──────────────────────
      if (!sessionId && line.sessionId) {
        sessionId = line.sessionId;
        const session: MemorySession = {
          id: sessionId,
          agent: "claude",
          project_id: config.project_id,
          project_path: projectPath,
          started_at: ts,
          model: line.message?.model ?? undefined,
          git_branch: line.gitBranch ?? undefined,
        };
        if (!db.sessionExists(sessionId)) {
          db.upsertSession(session);
          sessions_added++;
        }
      }

      if (!sessionId) continue;

      seq++;

      // ── user message ───────────────────────────────────────────────────────
      if (line.type === "user" && line.message?.content) {
        const text = extractText(line.message.content);
        if (text) {
          db.insertEvent({ session_id: sessionId, seq, ts, kind: "user_message", role: "user", content: text });
          events_added++;
        }
        continue;
      }

      // ── assistant message ──────────────────────────────────────────────────
      if (line.type === "assistant" && Array.isArray(line.message?.content)) {
        for (const rawBlock of line.message!.content as ContentBlock[]) {
          seq++;
          if (rawBlock.type === "text") {
            const b = rawBlock as Extract<ContentBlock, { type: "text" }>;
            if (b.text) {
              db.insertEvent({ session_id: sessionId, seq, ts, kind: "assistant_message", role: "assistant", content: b.text });
              events_added++;
            }
          } else if (rawBlock.type === "tool_use") {
            const b = rawBlock as Extract<ContentBlock, { type: "tool_use" }>;
            db.insertEvent({
              session_id: sessionId, seq, ts, kind: "tool_call",
              tool_name: b.name,
              tool_input: JSON.stringify(b.input ?? {}),
            });
            events_added++;
          } else if (rawBlock.type === "tool_result") {
            const b = rawBlock as Extract<ContentBlock, { type: "tool_result" }>;
            const output = typeof b.content === "string"
              ? b.content
              : JSON.stringify(b.content ?? "");
            db.insertEvent({ session_id: sessionId, seq, ts, kind: "tool_result", tool_output: output });
            events_added++;
          } else if (rawBlock.type === "thinking") {
            const b = rawBlock as Extract<ContentBlock, { type: "thinking" }>;
            if (b.thinking) {
              db.insertEvent({ session_id: sessionId, seq, ts, kind: "thinking", thinking: b.thinking });
              events_added++;
            }
          }
        }
      }
    }

    db.upsertWatermark({ adapter: "claude", last_file: filename, last_offset: 0, updated_at: Date.now() });
  }

  return { adapter: "claude", sessions_added, events_added, skipped };
}

// ─────────────────────────────────────────────────────────────────────────────
// Private helpers
// ─────────────────────────────────────────────────────────────────────────────

function extractText(content: ContentBlock[] | string): string {
  if (typeof content === "string") return content;
  return content
    .filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}
