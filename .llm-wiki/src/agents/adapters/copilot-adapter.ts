/**
 * copilot-adapter — Ingests GitHub Copilot session buffers into AgentMemoryDB.
 *
 * Copilot (via the .llm-wiki capture system) stores session events at:
 *   <wikiRoot>/daily/.session-buffers/<sessionId>.jsonl
 *
 * Each line is either:
 *   { kind: "prompt", pid, timestamp, prompt }
 *   { kind: "tool",   pid, timestamp, toolName, success, digest }
 *
 * This adapter is synchronous — buffer files are small local files that
 * are always fully written before collection runs.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { AgentMemoryDB } from "../memory-db.js";
import type { MemoryConfig, MemoryIngestResult, MemorySession } from "../types.js";

// ─────────────────────────────────────────────────────────────────────────────
// Buffer entry types (from src/capture/buffer.ts)
// ─────────────────────────────────────────────────────────────────────────────

interface PromptBufferEntry {
  kind: "prompt";
  pid: number;
  timestamp: string;
  prompt: string;
}

interface ToolBufferEntry {
  kind: "tool";
  pid: number;
  timestamp: string;
  toolName: string;
  success: boolean;
  digest: string;
}

type BufferEntry = PromptBufferEntry | ToolBufferEntry;

// ─────────────────────────────────────────────────────────────────────────────
// Path helper
// ─────────────────────────────────────────────────────────────────────────────

/** Returns the buffer directory path for a given wiki root. */
export function copilotBufferDir(wikiRoot: string): string {
  return join(wikiRoot, "daily", ".session-buffers");
}

// ─────────────────────────────────────────────────────────────────────────────
// Main ingest function
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ingests all new Copilot session buffer files into the memory database.
 * Synchronous — buffer files are always small and complete.
 *
 * @param db       - Open AgentMemoryDB instance.
 * @param config   - Project identity from the .harness file.
 * @param wikiRoot - Absolute path to the .llm-wiki directory.
 * @returns Ingest summary.
 */
export function ingestCopilot(
  db: AgentMemoryDB,
  config: MemoryConfig,
  wikiRoot: string,
): MemoryIngestResult {
  let sessions_added = 0;
  let events_added = 0;
  let skipped = 0;

  const bufferDir = copilotBufferDir(wikiRoot);
  if (!existsSync(bufferDir)) {
    return { adapter: "copilot", sessions_added, events_added, skipped };
  }

  let files: string[];
  try {
    files = readdirSync(bufferDir)
      .filter((f) => f.endsWith(".jsonl"))
      .sort();
  } catch {
    return { adapter: "copilot", sessions_added, events_added, skipped, error: `Cannot read ${bufferDir}` };
  }

  const watermark = db.getWatermark("copilot");
  const lastFile = watermark?.last_file ?? "";

  for (const filename of files) {
    if (filename <= lastFile) {
      skipped++;
      continue;
    }

    const filePath = join(bufferDir, filename);
    let lines: string[];
    try {
      lines = readFileSync(filePath, "utf8").split("\n").filter(Boolean);
    } catch {
      continue;
    }

    const sessionId = basename(filename, ".jsonl");

    // Determine started_at from first entry timestamp
    let startedAt = Date.now();
    if (lines.length > 0) {
      try {
        const first = JSON.parse(lines[0]) as BufferEntry;
        startedAt = new Date(first.timestamp).getTime();
      } catch {
        /* use default */
      }
    }

    if (!db.sessionExists(sessionId)) {
      const session: MemorySession = {
        id: sessionId,
        agent: "copilot",
        project_id: config.project_id,
        project_path: wikiRoot,
        started_at: startedAt,
      };
      db.upsertSession(session);
      sessions_added++;
    }

    let seq = 0;
    for (const raw of lines) {
      let entry: BufferEntry;
      try {
        entry = JSON.parse(raw) as BufferEntry;
      } catch {
        continue;
      }

      const ts = new Date(entry.timestamp).getTime();
      seq++;

      if (entry.kind === "prompt") {
        db.insertEvent({
          session_id: sessionId,
          seq,
          ts,
          kind: "user_message",
          role: "user",
          content: entry.prompt,
        });
        events_added++;
      } else if (entry.kind === "tool") {
        db.insertEvent({
          session_id: sessionId,
          seq,
          ts,
          kind: "tool_call",
          tool_name: entry.toolName,
          content: entry.digest,
        });
        events_added++;
      }
    }

    db.upsertWatermark({
      adapter: "copilot",
      last_file: filename,
      last_offset: 0,
      updated_at: Date.now(),
    });
  }

  return { adapter: "copilot", sessions_added, events_added, skipped };
}