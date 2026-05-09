import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";

const SAFE_SESSION_ID = /^[A-Za-z0-9_-]+$/;

function counterPath(wikiRoot: string, sessionId: string): string {
  if (!SAFE_SESSION_ID.test(sessionId)) {
    throw new Error(`unsafe sessionId: ${sessionId}`);
  }
  return join(wikiRoot, "daily", ".session-buffers", `${sessionId}.count`);
}

/**
 * Per-session tool-call counter, persisted across hook invocations.
 *
 * Each JSON-hook fire is a fresh process, so an in-memory counter would lose
 * state. A tiny text file under `daily/.session-buffers/<sid>.count` keeps
 * the count durable while remaining trivially inspectable.
 */
export async function readToolCount(wikiRoot: string, sessionId: string): Promise<number> {
  const path = counterPath(wikiRoot, sessionId);
  if (!existsSync(path)) return 0;
  const raw = await readFile(path, "utf8");
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export async function bumpToolCount(wikiRoot: string, sessionId: string): Promise<number> {
  const path = counterPath(wikiRoot, sessionId);
  await mkdir(join(wikiRoot, "daily", ".session-buffers"), { recursive: true });
  const next = (await readToolCount(wikiRoot, sessionId)) + 1;
  await writeFile(path, String(next), "utf8");
  return next;
}

export async function resetToolCount(wikiRoot: string, sessionId: string): Promise<void> {
  const path = counterPath(wikiRoot, sessionId);
  if (existsSync(path)) {
    await rm(path);
  }
}
