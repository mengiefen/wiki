/**
 * gemini-adapter — Ingests google-gemini/gemini-cli sessions into AgentMemoryDB.
 *
 * Gemini CLI stores sessions as JSON files scoped per project:
 *   ~/.gemini/tmp/<SHA256(projectPath)>/chats/session-*.json
 *
 * Each session file is a JSON object:
 *   {
 *     "sessionId":   "<uuid>",
 *     "startTime":   "<ISO8601>",
 *     "lastUpdated": "<ISO8601>",
 *     "messages": [
 *       { "type": "user",   "message": "...", "timestamp": "<ISO8601>" },
 *       { "type": "gemini", "message": "...", "timestamp": "<ISO8601>" },
 *       { "type": "info",   "message": "...", "timestamp": "<ISO8601>" }
 *     ]
 *   }
 *
 * Message type mapping:
 *   "user"   → user_message
 *   "gemini" → assistant_message
 *   "info"   → skipped (system/meta lines)
 *
 * Watermark: last processed session filename (lexicographically sortable
 * because files are named session-YYYY-MM-DDTHH-MM-<hash>.json).
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import type { AgentMemoryDB } from "../memory-db.js";
import type { MemoryConfig, MemoryIngestResult, MemorySession } from "../types.js";

// ─────────────────────────────────────────────────────────────────────────────
// Internal types
// ─────────────────────────────────────────────────────────────────────────────

interface GeminiSessionFile {
  sessionId?: string;
  startTime?: string;
  lastUpdated?: string;
  messages?: GeminiMessage[];
}

interface GeminiMessage {
  type: string;
  message?: string;
  timestamp?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Path helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Computes the SHA-256 hash of an absolute project path.
 * This is how Gemini CLI names per-project subdirectories.
 *
 * @param projectPath - Absolute path to the project root.
 * @returns Lowercase hex SHA-256 digest.
 */
export function geminiProjectHash(projectPath: string): string {
  return createHash("sha256").update(projectPath).digest("hex");
}

/**
 * Returns the ~/.gemini/tmp/<hash>/chats directory for a given project.
 *
 * @param projectPath - Absolute path to the project root.
 * @returns Absolute path to the chats directory.
 */
export function geminiChatsDir(projectPath: string): string {
  return join(homedir(), ".gemini", "tmp", geminiProjectHash(projectPath), "chats");
}

// ─────────────────────────────────────────────────────────────────────────────
// Main ingest function
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ingests new Gemini CLI session JSON files into the memory database.
 *
 * @param db          - Open AgentMemoryDB instance.
 * @param config      - Project identity from the .harness file.
 * @param projectPath - Absolute path to the project root.
 * @returns Ingest summary.
 */
export function ingestGemini(
  db: AgentMemoryDB,
  config: MemoryConfig,
  projectPath: string,
): MemoryIngestResult {
  let sessions_added = 0;
  let events_added = 0;
  let skipped = 0;

  const chatsDir = geminiChatsDir(projectPath);
  if (!existsSync(chatsDir)) {
    return { adapter: "gemini", sessions_added, events_added, skipped };
  }

  let files: string[];
  try {
    files = readdirSync(chatsDir)
      .filter((f) => f.startsWith("session-") && f.endsWith(".json"))
      .sort(); // lexicographic = chronological (session-YYYY-MM-DD... format)
  } catch {
    return { adapter: "gemini", sessions_added, events_added, skipped, error: `Cannot read ${chatsDir}` };
  }

  const watermark = db.getWatermark("gemini");
  const lastFile = watermark?.last_file ?? "";

  for (const filename of files) {
    if (filename <= lastFile) {
      skipped++;
      continue;
    }

    const filePath = join(chatsDir, filename);
    let session: GeminiSessionFile;
    try {
      session = JSON.parse(readFileSync(filePath, "utf8")) as GeminiSessionFile;
    } catch {
      continue;
    }

    const sessionId = session.sessionId ?? filename.replace(".json", "");
    const startedAt = session.startTime
      ? new Date(session.startTime).getTime()
      : Date.now();
    const endedAt = session.lastUpdated
      ? new Date(session.lastUpdated).getTime()
      : undefined;

    // ── Upsert session ─────────────────────────────────────────────────────
    if (!db.sessionExists(sessionId)) {
      const memSession: MemorySession = {
        id: sessionId,
        agent: "gemini",
        project_id: config.project_id,
        project_path: projectPath,
        started_at: startedAt,
        ended_at: endedAt,
        first_prompt: extractFirstPrompt(session.messages ?? []),
      };
      db.upsertSession(memSession);
      sessions_added++;
    }

    // ── Ingest messages ────────────────────────────────────────────────────
    const messages = session.messages ?? [];
    let seq = 0;

    for (const msg of messages) {
      const ts = msg.timestamp ? new Date(msg.timestamp).getTime() : startedAt;
      const text = (msg.message ?? "").trim();
      if (!text) continue;

      if (msg.type === "user") {
        seq++;
        db.insertEvent({
          session_id: sessionId,
          seq,
          ts,
          kind: "user_message",
          role: "user",
          content: text,
        });
        events_added++;
      } else if (msg.type === "gemini") {
        seq++;
        db.insertEvent({
          session_id: sessionId,
          seq,
          ts,
          kind: "assistant_message",
          role: "assistant",
          content: text,
        });
        events_added++;
      }
      // "info" messages are skipped — they are system/meta lines
    }

    db.upsertWatermark({
      adapter: "gemini",
      last_file: filename,
      last_offset: 0,
      updated_at: Date.now(),
    });
  }

  return { adapter: "gemini", sessions_added, events_added, skipped };
}

// ─────────────────────────────────────────────────────────────────────────────
// Private helpers
// ─────────────────────────────────────────────────────────────────────────────

function extractFirstPrompt(messages: GeminiMessage[]): string | undefined {
  const first = messages.find((m) => m.type === "user" && m.message?.trim());
  if (!first?.message) return undefined;
  return first.message.slice(0, 500).trim();
}

