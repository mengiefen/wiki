import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

export type PromptEvent = "prompt" | "tool";

interface PromptLogEntry {
  ts: string;
  event: PromptEvent;
  payload: string;
}

export function resolveTmpSessionLogPath(wikiRoot: string, sessionId: string): string {
  return join(wikiRoot, "daily", `.tmp-${sessionId}.log.ndjson`);
}

export function appendPromptEvent(
  logPath: string,
  event: PromptEvent,
  payload: string,
  isoTs: string = new Date().toISOString(),
): void {
  mkdirSync(dirname(logPath), { recursive: true });

  const entry: PromptLogEntry = {
    ts: isoTs,
    event,
    payload,
  };

  appendFileSync(logPath, `${JSON.stringify(entry)}\n`, "utf8");
}

export function main(): void {
  const wikiRoot = process.env.WIKI_ROOT ?? ".llm-wiki";
  const sessionId = process.env.HOOK_SESSION_ID ?? "unknown";
  const eventArg = (process.argv[2] ?? "prompt") as PromptEvent;
  const payload =
    process.env.HOOK_PAYLOAD ?? process.argv.slice(3).join(" ") ?? "";

  appendPromptEvent(resolveTmpSessionLogPath(wikiRoot, sessionId), eventArg, payload);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
