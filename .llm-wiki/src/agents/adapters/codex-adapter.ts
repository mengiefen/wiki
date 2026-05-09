/**
 * codex-adapter — Ingests Codex CLI rollout JSONL files into AgentMemoryDB.
 *
 * Codex CLI stores sessions at:
 *   ~/.codex/sessions/YYYY/MM/DD/rollout-<timestamp>-<uuid>.jsonl
 *
 * Each line: { timestamp: string, type: string, payload: { type: string, ... } }
 *
 * The outer `type` is the record kind; the inner `payload.type` is the subtype.
 *
 * Relevant outer type + payload.type mappings (verified against real sessions):
 *   session_meta                           → MemorySession
 *     payload: { id, cwd, model_provider, git: { branch, sha } }
 *
 *   event_msg:user_message                 → user_message event
 *     payload: { type: "user_message", message: string }
 *   event_msg:agent_message                → assistant_message event
 *     payload: { type: "agent_message", message: string }
 *   event_msg:agent_reasoning              → thinking event
 *     payload: { type: "agent_reasoning", text: string }
 *
 *   response_item:function_call            → tool_call event
 *     payload: { type: "function_call", name: string, arguments: string }
 *   response_item:function_call_output     → tool_result event
 *     payload: { type: "function_call_output", output: string }
 *   response_item:custom_tool_call         → tool_call event
 *     payload: { type: "custom_tool_call", name: string, input: string }
 *   response_item:reasoning                → thinking event
 *     payload: { type: "reasoning", summary: array }
 *
 * Skipped: task_started, task_complete, token_count, turn_context,
 *          response_item:message, response_item:web_search_call, etc.
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { homedir } from "node:os";
import type { AgentMemoryDB } from "../memory-db.js";
import type { MemoryConfig, MemoryIngestResult, MemorySession } from "../types.js";

// ─────────────────────────────────────────────────────────────────────────────
// Native JSONL types
// ─────────────────────────────────────────────────────────────────────────────

interface CodexLine {
  timestamp?: string;
  type?: string;
  payload?: Record<string, unknown>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Path helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Returns the ~/.codex/sessions directory. */
export function codexSessionsDir(): string {
  return join(homedir(), ".codex", "sessions");
}

/**
 * Recursively collects all .jsonl files under a directory, sorted by path.
 * Path lexicographic sort = YYYY/MM/DD/filename chronological order.
 */
export function collectJsonlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  function walk(current: string): void {
    let entries: string[];
    try {
      entries = readdirSync(current, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((e) => e.name);
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(current, entry);
      // Check if entry is a directory by trying readdirSync; fallback to name heuristic
      try {
        readdirSync(full);
        walk(full);
      } catch {
        if (entry.endsWith(".jsonl")) files.push(full);
      }
    }
  }
  walk(dir);
  return files;
}

// ─────────────────────────────────────────────────────────────────────────────
// Main ingest function
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ingests all new Codex CLI session JSONL files into the memory database.
 *
 * @param db          - Open AgentMemoryDB instance.
 * @param config      - Project identity from the .harness file.
 * @param projectPath - Absolute path to the project root (used for cwd filtering).
 * @returns Ingest summary.
 */
export function ingestCodex(
  db: AgentMemoryDB,
  config: MemoryConfig,
  projectPath: string,
): MemoryIngestResult {
  let sessions_added = 0;
  let events_added = 0;
  let skipped = 0;

  const sessionsDir = codexSessionsDir();
  if (!existsSync(sessionsDir)) {
    return { adapter: "codex", sessions_added, events_added, skipped };
  }

  const files = collectJsonlFiles(sessionsDir);
  const watermark = db.getWatermark("codex");
  const lastFile = watermark?.last_file ?? "";

  for (const filePath of files) {
    const relPath = filePath.replace(sessionsDir + "/", "");
    if (relPath <= lastFile) {
      skipped++;
      continue;
    }

    let lines: string[];
    try {
      lines = readFileSync(filePath, "utf8").split("\n").filter(Boolean);
    } catch {
      continue;
    }

    let sessionId: string | null = null;
    let sessionMatches = false;
    let seq = 0;

    for (const raw of lines) {
      let line: CodexLine;
      try {
        line = JSON.parse(raw) as CodexLine;
      } catch {
        continue;
      }

      const payload = line.payload ?? {};
      const ts = line.timestamp ? new Date(line.timestamp).getTime() : Date.now();
      // payload.type is the sub-kind for both event_msg and response_item records
      const subtype = (payload.type as string | undefined) ?? "";

      // ── session_meta → determine if this file belongs to our project ───────
      if (line.type === "session_meta") {
        const cwd = (payload.cwd as string | undefined) ?? "";
        if (!cwd.startsWith(projectPath)) {
          sessionMatches = false;
          break; // skip entire file — wrong project
        }
        sessionMatches = true;
        sessionId = (payload.id as string | undefined) ?? basename(filePath, ".jsonl");

        const session: MemorySession = {
          id: sessionId,
          agent: "codex",
          project_id: config.project_id,
          project_path: cwd,
          started_at: ts,
          model: (payload.model_provider as string | undefined) ?? undefined,
          git_branch: ((payload.git as Record<string, unknown> | undefined)?.branch as string | undefined) ?? undefined,
          git_sha: ((payload.git as Record<string, unknown> | undefined)?.sha as string | undefined) ?? undefined,
        };
        if (!db.sessionExists(sessionId)) {
          db.upsertSession(session);
          sessions_added++;
        }
        continue;
      }

      if (!sessionMatches || !sessionId) continue;

      seq++;

      // ── event_msg subtypes ─────────────────────────────────────────────────
      if (line.type === "event_msg") {
        if (subtype === "user_message") {
          // Real format: payload.message (not payload.text or payload.content)
          const text = String((payload.message as unknown) ?? (payload.text as unknown) ?? "");
          if (text) {
            db.insertEvent({ session_id: sessionId, seq, ts, kind: "user_message", role: "user", content: text });
            events_added++;
          }
        } else if (subtype === "agent_message") {
          // Real format: payload.message (not payload.content)
          const content = String((payload.message as unknown) ?? (payload.content as unknown) ?? "");
          if (content) {
            db.insertEvent({ session_id: sessionId, seq, ts, kind: "assistant_message", role: "assistant", content });
            events_added++;
          }
        } else if (subtype === "agent_reasoning") {
          // Real format: payload.text
          const thinking = String((payload.text as unknown) ?? (payload.content as unknown) ?? "");
          if (thinking) {
            db.insertEvent({ session_id: sessionId, seq, ts, kind: "thinking", thinking });
            events_added++;
          }
        }
        continue;
      }

      // ── response_item subtypes ────────────────────────────────────────────
      if (line.type === "response_item") {
        if (subtype === "function_call" || subtype === "custom_tool_call") {
          const name = String((payload.name as unknown) ?? "");
          // function_call uses `arguments` (JSON string); custom_tool_call uses `input`
          const args = (payload.arguments as unknown) ?? (payload.input as unknown) ?? {};
          db.insertEvent({
            session_id: sessionId, seq, ts, kind: "tool_call",
            tool_name: name,
            tool_input: typeof args === "string" ? args : JSON.stringify(args),
          });
          events_added++;
        } else if (subtype === "function_call_output" || subtype === "custom_tool_call_output") {
          const output = String((payload.output as unknown) ?? (payload.content as unknown) ?? "");
          db.insertEvent({ session_id: sessionId, seq, ts, kind: "tool_result", tool_output: output });
          events_added++;
        } else if (subtype === "reasoning") {
          // payload.summary is an array of summary objects; join as text
          const summaryArr = payload.summary;
          const thinking = Array.isArray(summaryArr)
            ? summaryArr.map((s: unknown) => {
                if (typeof s === "object" && s !== null && "text" in s) return (s as { text: string }).text;
                return String(s);
              }).join("\n")
            : String((payload.content as unknown) ?? "");
          if (thinking) {
            db.insertEvent({ session_id: sessionId, seq, ts, kind: "thinking", thinking });
            events_added++;
          }
        }
      }
    }

    db.upsertWatermark({ adapter: "codex", last_file: relPath, last_offset: 0, updated_at: Date.now() });
  }

  return { adapter: "codex", sessions_added, events_added, skipped };
}
