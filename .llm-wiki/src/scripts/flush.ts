import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../lib/config.js";
import { loadPrompt } from "../lib/prompt-loader.js";
import { createWikiRunPrompt } from "../lib/provider-factory.js";
import { resolveWikiRoot } from "../lib/wiki-root.js";

export interface RunFlushOptions {
  transcriptPath: string;
  wikiRoot: string;
  now?: Date;
  /**
   * Headless prompt runner. Defaults to {@link runHeadlessPrompt} which opens
   * a real Copilot SDK session. Tests can substitute a stub.
   */
  runPrompt?: (prompt: string) => Promise<string>;
}

/**
 * Run the headless extraction step for a single session transcript.
 *
 * Opens a Copilot session via the SDK (through `runPrompt`), asks Copilot to
 * summarise the transcript, and appends the result to today's daily log with
 * a `sources:` provenance frontmatter block.
 *
 * Honors the `WIKI_INVOKED_BY=memory_flush` env-var recursion guard.
 */
export async function runFlush(options: RunFlushOptions): Promise<void> {
  if (process.env.WIKI_INVOKED_BY === "memory_flush") {
    return;
  }

  const { transcriptPath, wikiRoot } = options;
  const now = options.now ?? new Date();
  const runPrompt = options.runPrompt ?? createWikiRunPrompt(loadConfig(wikiRoot), wikiRoot);

  if (!existsSync(transcriptPath)) {
    throw new Error(`Transcript not found: ${transcriptPath}`);
  }

  const instructions = loadPrompt("flush-extraction", wikiRoot).text;
  const transcript = readFileSync(transcriptPath, "utf8");
  const prompt = `${instructions}\n\nTRANSCRIPT:\n${transcript}`;
  const extracted = (await runPrompt(prompt)).trim();

  const day = now.toISOString().slice(0, 10);
  const dailyDir = join(wikiRoot, "daily");
  mkdirSync(dailyDir, { recursive: true });

  const dailyPath = join(dailyDir, `${day}.md`);
  const block = [
    "",
    "---",
    `session: ${now.toISOString()}`,
    "sources:",
    `  - ${transcriptPath}`,
    "---",
    "",
    extracted,
    "",
  ].join("\n");
  appendFileSync(dailyPath, block, "utf8");
}

export async function main(): Promise<void> {
  const wikiRoot = resolveWikiRoot(import.meta.url);
  const argv = process.argv.slice(2);

  if (argv.includes("--inbox")) {
    await runInboxFlush({ wikiRoot });
    return;
  }

  const argIndex = argv.indexOf("--transcript");
  const transcriptPath = argIndex >= 0 ? argv[argIndex + 1] : "";
  if (!transcriptPath) {
    process.stderr.write(
      "Usage: node flush.js --transcript <path>\n" +
        "       node flush.js --inbox\n",
    );
    process.exitCode = 1;
    return;
  }
  await runFlush({ transcriptPath, wikiRoot });
}

/**
 * Manual flush helper: read every text file in `inbox/` and append a single
 * daily-log block summarising them. Useful when the user has dropped files
 * in via `ingest.js` and wants them captured immediately without waiting
 * for the next session-end hook.
 */
export async function runInboxFlush(
  options: { wikiRoot: string; now?: Date; runPrompt?: (p: string) => Promise<string> },
): Promise<void> {
  if (process.env.WIKI_INVOKED_BY === "memory_flush") {
    return;
  }
  const { wikiRoot } = options;
  const now = options.now ?? new Date();
  const runPrompt = options.runPrompt ?? createWikiRunPrompt(loadConfig(wikiRoot), wikiRoot);
  const inboxDir = join(wikiRoot, "inbox");
  if (!existsSync(inboxDir)) return;
  const files = readdirSync(inboxDir).filter((f) =>
    f.endsWith(".md") || f.endsWith(".txt"),
  );
  if (files.length === 0) return;

  const bundled = files
    .map((f) => `## inbox/${f}\n\n${readFileSync(join(inboxDir, f), "utf8")}`)
    .join("\n\n");
  const instructions = loadPrompt("flush-extraction", wikiRoot).text;
  const prompt = `${instructions}\n\nINBOX:\n${bundled}`;
  const extracted = (await runPrompt(prompt)).trim();

  const day = now.toISOString().slice(0, 10);
  const dailyDir = join(wikiRoot, "daily");
  mkdirSync(dailyDir, { recursive: true });
  const dailyPath = join(dailyDir, `${day}.md`);
  const block = [
    "",
    "---",
    `session: ${now.toISOString()}`,
    "sources:",
    ...files.map((f) => `  - inbox/${f}`),
    "---",
    "",
    extracted,
    "",
  ].join("\n");
  appendFileSync(dailyPath, block, "utf8");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    process.stderr.write(`flush failed: ${(err as Error).message}\n`);
    process.exitCode = 1;
  });
}
