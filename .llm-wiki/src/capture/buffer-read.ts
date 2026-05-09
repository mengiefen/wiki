import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { BufferEntry } from "./buffer.js";

const SAFE_SESSION_ID = /^[A-Za-z0-9_-]+$/;
const BUFFER_DIR = join("daily", ".session-buffers");

function bufferPath(wikiRoot: string, sessionId: string): string {
  if (!SAFE_SESSION_ID.test(sessionId)) {
    throw new Error(`unsafe sessionId: ${sessionId}`);
  }
  return join(wikiRoot, BUFFER_DIR, `${sessionId}.jsonl`);
}

/**
 * Read the per-session JSONL buffer.
 *
 * Returns an empty array when the buffer is absent. Malformed lines are
 * silently skipped — flush should never crash on a half-written record.
 */
export async function readBuffer(wikiRoot: string, sessionId: string): Promise<BufferEntry[]> {
  const path = bufferPath(wikiRoot, sessionId);
  if (!existsSync(path)) return [];

  const raw = await readFile(path, "utf8");
  const out: BufferEntry[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim().length === 0) continue;
    try {
      out.push(JSON.parse(line) as BufferEntry);
    } catch {
      // skip malformed line
    }
  }
  return out;
}

/**
 * List every sessionId that has a buffer file under `daily/.session-buffers/`.
 * Counter files (`.count`) and any other non-`.jsonl` siblings are ignored.
 */
export async function listSessions(wikiRoot: string): Promise<string[]> {
  const dir = join(wikiRoot, BUFFER_DIR);
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir);
  return entries
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => name.slice(0, -".jsonl".length));
}
