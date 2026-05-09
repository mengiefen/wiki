import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { loadConfig } from "../lib/config.js";
import { loadPrompt } from "../lib/prompt-loader.js";
import { createWikiRunPrompt } from "../lib/provider-factory.js";
import { computeManifest, loadManifest, saveManifest, diffManifest } from "../lib/manifest.js";
import { addProvenance } from "../lib/provenance.js";
import { resolveWikiRoot } from "../lib/wiki-root.js";
import { startCompileSession, readResumeSnapshot } from "../lib/compile-session.js";

export interface RunCompileOptions {
  wikiRoot: string;
  runPrompt?: (prompt: string) => Promise<string>;
  now?: Date;
  /**
   * If true, ignore `state.json` and force-recompile every daily log.
   * Equivalent to the `--all` CLI flag.
   */
  all?: boolean;
}

interface CompileOutput {
  articles: Array<{ path: string; content: string }>;
  index: string;
  hot?: string;
}



interface ChangedLog {
  path: string;
  fileName: string;
  hash: string;
}

function shortHash(s: string): string {
  return createHash("sha256").update(s).digest("hex").slice(0, 12);
}

/**
 * Extract a JSON object from an LLM response.
 *
 * LLMs sometimes wrap JSON in ```json ... ``` code fences or add a brief
 * preamble despite instructions. This locates the outermost `{...}` block.
 */
function extractJsonObject(raw: string): string {
  // The LLM may wrap the whole object in ```json ... ``` AND include nested
  // ``` code blocks inside content strings. A non-greedy fence match would
  // terminate at the first inner fence. Strip an opening fence (if any) and
  // trust outermost `{...}` braces on the remainder.
  let candidate = raw.trim();
  const openFence = candidate.match(/^```(?:json)?\s*/i);
  if (openFence) {
    candidate = candidate.slice(openFence[0].length);
    const closeFence = candidate.lastIndexOf("```");
    if (closeFence >= 0) candidate = candidate.slice(0, closeFence);
  }
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return candidate.slice(start, end + 1);
  }
  return candidate;
}

function loadStateFile(stateFile: string): Record<string, string> {
  if (!existsSync(stateFile)) return {};
  const raw = readFileSync(stateFile, "utf8").trim();
  return raw ? (JSON.parse(raw) as Record<string, string>) : {};
}

function saveStateFile(stateFile: string, state: Record<string, string>): void {
  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

function collectChangedDailyLogs(
  wikiRoot: string,
  state: Record<string, string>,
  forceAll = false,
): ChangedLog[] {
  const dailyDir = join(wikiRoot, "daily");
  if (!existsSync(dailyDir)) return [];
  const files = readdirSync(dailyDir)
    .filter((n) => n.endsWith(".md") && !n.startsWith(".tmp-"))
    .sort();

  const changed: ChangedLog[] = [];
  for (const fileName of files) {
    const path = join(dailyDir, fileName);
    const hash = shortHash(readFileSync(path, "utf8"));
    if (forceAll || state[path] !== hash) {
      changed.push({ path, fileName, hash });
    }
  }
  return changed;
}

/**
 * Collect every text file currently sitting in `inbox/` as additional input
 * for the compiler. These are sources ingested via `ingest.js` that have
 * not yet been folded into a daily log.
 */
function collectInboxSources(wikiRoot: string): Array<{ name: string; content: string }> {
  const inboxDir = join(wikiRoot, "inbox");
  if (!existsSync(inboxDir)) return [];
  return readdirSync(inboxDir)
    .filter((n) => n.endsWith(".md") || n.endsWith(".txt"))
    .map((name) => ({ name, content: readFileSync(join(inboxDir, name), "utf8") }));
}

/**
 * Compile changed daily logs into wiki articles by opening a headless Copilot
 * SDK session and asking it to synthesise the markdown.
 *
 * Side-effects:
 *   - writes new/updated articles under `knowledge/`
 *   - writes `knowledge/index.md` and `knowledge/hot.md`
 *   - updates `scripts/state.json` (per-daily-log hash) and `.manifest.json`
 *     (per-article hash)
 *   - appends a build entry to `knowledge/log.md`
 */
export async function runCompile(options: RunCompileOptions): Promise<void> {
  if (process.env.WIKI_INVOKED_BY) {
    return;
  }

  const { wikiRoot } = options;
  const runPrompt = options.runPrompt ?? createWikiRunPrompt(loadConfig(wikiRoot), wikiRoot);
  const now = options.now ?? new Date();
  const session = await startCompileSession(wikiRoot);

  const stateFile = join(wikiRoot, "scripts", "state.json");
  const state = loadStateFile(stateFile);
  const changed = collectChangedDailyLogs(wikiRoot, state, options.all === true);
  const inboxSources = collectInboxSources(wikiRoot);
  if (changed.length === 0 && inboxSources.length === 0) {
    return;
  }

  const indexPath = join(wikiRoot, "knowledge", "index.md");
  const currentIndex = existsSync(indexPath) ? readFileSync(indexPath, "utf8") : "";
  const dailyContents = changed
    .map(({ fileName, path }) => `## daily/${fileName}\n\n${readFileSync(path, "utf8")}`)
    .join("\n\n");
  const inboxContents = inboxSources
    .map((s) => `## inbox/${s.name}\n\n${s.content}`)
    .join("\n\n");

  const promptParts = [
    loadPrompt("compile", wikiRoot).text,
    "",
    "## CURRENT INDEX",
    currentIndex || "(empty)",
  ];
  if (dailyContents) {
    promptParts.push("", "## NEW DAILY LOGS", dailyContents);
  }
  if (inboxContents) {
    promptParts.push("", "## INBOX SOURCES", inboxContents);
  }
  const prompt = promptParts.join("\n");

  const raw = (await runPrompt(prompt)).trim();
  // Always write raw to a debug file before parsing, so truncation/parse
  // failures are diagnosable from disk rather than from a 500-char snippet.
  try {
    const debugPath = join(wikiRoot, "daily", ".tmp-compile-raw.log");
    mkdirSync(dirname(debugPath), { recursive: true });
    writeFileSync(debugPath, raw, "utf8");
  } catch {
    /* best-effort */
  }
  const jsonText = extractJsonObject(raw);
  let parsed: CompileOutput;
  try {
    parsed = JSON.parse(jsonText) as CompileOutput;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    session.recordError(`JSON parse failed: ${msg}`);
    throw new Error(
      `compile output was not valid JSON (${msg}).\n` +
        `Raw response written to daily/.tmp-compile-raw.log (${raw.length} chars).\n` +
        `First 500 chars:\n${raw.slice(0, 500)}`,
    );
  }

  const sources = [
    ...changed.map(({ fileName }) => `daily/${fileName}`),
    ...inboxSources.map((s) => `inbox/${s.name}`),
  ];

  for (const article of parsed.articles ?? []) {
    const fullPath = join(wikiRoot, article.path);
    mkdirSync(dirname(fullPath), { recursive: true });
    const stamped = addProvenance(article.content, sources);
    try {
      writeFileSync(fullPath, stamped, "utf8");
      session.recordArticle(article.path, "written");
    } catch (err) {
      session.recordError(`write failed for ${article.path}: ${String(err)}`);
      session.recordArticle(article.path, "error");
    }
  }

  mkdirSync(dirname(indexPath), { recursive: true });
  writeFileSync(indexPath, parsed.index, "utf8");

  if (parsed.hot) {
    writeFileSync(join(wikiRoot, "knowledge", "hot.md"), parsed.hot, "utf8");
  }

  for (const c of changed) {
    state[c.path] = c.hash;
  }
  saveStateFile(stateFile, state);

  // Update delta manifest (per-article hashes)
  const prevManifest = loadManifest(wikiRoot);
  const nextManifest = computeManifest(wikiRoot);
  saveManifest(wikiRoot, nextManifest);
  const diff = diffManifest(prevManifest, nextManifest);

  const logPath = join(wikiRoot, "knowledge", "log.md");
  appendFileSync(
    logPath,
    [
      `\n## ${now.toISOString()}`,
      `- Changed daily logs: ${changed.map((c) => c.fileName).join(", ")}`,
      `- Articles added: ${diff.added.length}`,
      `- Articles modified: ${diff.modified.length}`,
      `- Articles removed: ${diff.removed.length}`,
      "",
    ].join("\n"),
    "utf8",
  );

  session.complete();
}

export async function main(): Promise<void> {
  const wikiRoot = resolveWikiRoot(import.meta.url);
  const all = process.argv.includes("--all");

  if (process.argv.includes("--resume")) {
    const xml = await readResumeSnapshot(wikiRoot);
    if (xml) {
      process.stdout.write(xml + "\n");
    } else {
      process.stdout.write("(no resume snapshot available)\n");
    }
    return;
  }

  await runCompile({ wikiRoot, all });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    process.stderr.write(`compile failed: ${(err as Error).message}\n`);
    process.exitCode = 1;
  });
}
