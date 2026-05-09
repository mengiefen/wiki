import { join } from "node:path";
import { spawnDetached } from "../lib/process.js";

type SpawnLike = typeof spawnDetached;

export interface SessionEndOptions {
  transcriptPath: string;
  wikiRoot?: string;
  spawnImpl?: SpawnLike;
}

export function handleSessionEnd({
  transcriptPath,
  wikiRoot = ".llm-wiki",
  spawnImpl = spawnDetached,
}: SessionEndOptions): void {
  const flushScript = join(wikiRoot, "dist", "scripts", "flush.js");
  spawnImpl("node", [flushScript, "--transcript", transcriptPath], {
    WIKI_INVOKED_BY: "memory_flush",
  });
}

export function main(): void {
  const wikiRoot = process.env.WIKI_ROOT ?? ".llm-wiki";
  const sessionId = process.env.HOOK_SESSION_ID ?? "unknown";
  const transcriptPath = process.argv[2] ?? join(wikiRoot, "daily", `.tmp-${sessionId}.json`);

  handleSessionEnd({ transcriptPath, wikiRoot });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
