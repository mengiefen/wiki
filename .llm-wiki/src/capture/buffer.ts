import { mkdir, appendFile } from "node:fs/promises";
import { join } from "node:path";

export type PromptBufferEntry = {
  kind: "prompt";
  pid: string;
  timestamp: number;
  prompt: string;
};

export type ToolBufferEntry = {
  kind: "tool";
  pid: string;
  timestamp: number;
  toolName: string;
  success: boolean;
  digest: string;
};

export type BufferEntry = PromptBufferEntry | ToolBufferEntry;

/** Reject sessionIds that could escape the buffer directory. */
const SAFE_SESSION_ID = /^[A-Za-z0-9_-]+$/;

/**
 * Append one JSONL row to the per-session capture buffer.
 *
 * Buffer location: `<wikiRoot>/daily/.session-buffers/<sessionId>.jsonl`.
 * The file is created if missing; existing rows are never rewritten.
 */
export async function appendBuffer(
  wikiRoot: string,
  sessionId: string,
  entry: BufferEntry,
): Promise<void> {
  if (!SAFE_SESSION_ID.test(sessionId)) {
    throw new Error(`unsafe sessionId: ${sessionId}`);
  }
  const dir = join(wikiRoot, "daily", ".session-buffers");
  await mkdir(dir, { recursive: true });
  await appendFile(join(dir, `${sessionId}.jsonl`), JSON.stringify(entry) + "\n", "utf8");
}
