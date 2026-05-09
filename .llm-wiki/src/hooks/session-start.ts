import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const HOT_LIMIT = 5_000;
const DAILY_LIMIT = 3_000;
const INDEX_LIMIT = 15_000;

export interface SessionStartOptions {
  wikiRoot: string;
  now?: Date;
}

function readSlice(path: string, maxChars: number): string | null {
  if (!existsSync(path)) {
    return null;
  }
  return readFileSync(path, "utf8").slice(0, maxChars);
}

export function buildAdditionalContext({ wikiRoot, now = new Date() }: SessionStartOptions): string {
  const day = now.toISOString().slice(0, 10);
  const parts: string[] = [];

  const hot = readSlice(join(wikiRoot, "knowledge", "hot.md"), HOT_LIMIT);
  const daily = readSlice(join(wikiRoot, "daily", `${day}.md`), DAILY_LIMIT);
  const index = readSlice(join(wikiRoot, "knowledge", "index.md"), INDEX_LIMIT);

  if (hot) {
    parts.push(hot);
  }
  if (daily) {
    parts.push(daily);
  }
  if (index) {
    parts.push(index);
  }

  return parts.join("\n---\n");
}

export function main(): void {
  const wikiRoot = process.env.WIKI_ROOT ?? ".llm-wiki";
  const context = buildAdditionalContext({ wikiRoot });
  if (context) {
    process.stdout.write(context);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
