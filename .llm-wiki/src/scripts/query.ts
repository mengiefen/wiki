import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWikiRunPrompt } from "../lib/provider-factory.js";
import { loadPrompt } from "../lib/prompt-loader.js";
import { resolveWikiRoot } from "../lib/wiki-root.js";
import {
  queryWithFallback,
  type FallbackQueryResult,
  type QueryFallbackOptions,
} from "../lib/multi-index.js";
import { loadConfig, type WikiConfig } from "../lib/config.js";

export interface RunQueryOptions {
  question: string;
  wikiRoot: string;
  runPrompt?: (prompt: string) => Promise<string>;
  /**
   * If true, also write the answer into `knowledge/qa/<slug>.md` so future
   * sessions can find it via the index. The qa article is appended to
   * `knowledge/index.md` under a `## Q&A` section if missing.
   */
  fileBack?: boolean;
  now?: Date;
}



/**
 * Slugify a question into a filesystem-safe filename stem.
 *
 * Lowercase, alphanumeric + hyphens only, capped at 60 chars.
 */
export function slugifyQuestion(question: string): string {
  const base = question
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return (base || "question").slice(0, 60);
}

/**
 * Index-guided query: opens a headless Copilot session, gives it the wiki
 * index, and asks for a cited answer.
 */
export async function runQuery(options: RunQueryOptions): Promise<string> {
  const question = options.question.trim();
  if (!question) {
    throw new Error("question is required");
  }

  const indexPath = join(options.wikiRoot, "knowledge", "index.md");
  if (!existsSync(indexPath)) {
    return "Knowledge index not found — run `npm run wiki:compile` first.";
  }

  const index = readFileSync(indexPath, "utf8");
  const runPrompt = options.runPrompt ?? createWikiRunPrompt(loadConfig(options.wikiRoot), options.wikiRoot);
  const prompt = [
    loadPrompt("query", options.wikiRoot).text,
    "",
    "## INDEX",
    index,
    "",
    "## QUESTION",
    question,
  ].join("\n");

  return (await runPrompt(prompt)).trim();
}

/**
 * Persist a query+answer pair into `knowledge/qa/<slug>.md`.
 *
 * Returns the absolute path of the written file.
 */
export function fileBackAnswer(
  options: { question: string; answer: string; wikiRoot: string; now?: Date },
): string {
  const now = options.now ?? new Date();
  const slug = slugifyQuestion(options.question);
  const qaDir = join(options.wikiRoot, "knowledge", "qa");
  mkdirSync(qaDir, { recursive: true });
  const filePath = join(qaDir, `${slug}.md`);
  const day = now.toISOString().slice(0, 10);
  const body = [
    "---",
    `title: "${options.question.replace(/"/g, '\\"')}"`,
    `created: ${day}`,
    `updated: ${day}`,
    "tags: [qa]",
    "sources:",
    `  - query/${day}`,
    "---",
    "",
    `## Question`,
    "",
    options.question,
    "",
    `## Answer`,
    "",
    options.answer,
    "",
  ].join("\n");
  writeFileSync(filePath, body, "utf8");
  return filePath;
}

// ---------------------------------------------------------------------------
// runQueryMain — testable entry point (local-first with optional root fallback)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------

/**
 * Options for {@link runQueryMain}.
 */
export interface RunQueryMainOptions {
  /** The natural-language question to answer. */
  question: string;
  /** Absolute path to the local codebase wiki root. */
  localWikiRoot: string;
  /**
   * When provided, enables local-first → root-fallback mode.
   * When absent, queries only `localWikiRoot`.
   */
  treasureRoot?: string;
  /** Headless prompt runner. Defaults to the real Copilot SDK client. */
  runPrompt?: (prompt: string) => Promise<string>;
  /**
   * Hit-detector override forwarded to {@link queryWithFallback}.
   * Inject in tests for determinism.
   */
  isHit?: QueryFallbackOptions["isHit"];
  /**
   * Injectable config loader.
   *
   * Defaults to {@link loadConfig} (reads `<localWikiRoot>/wiki.config.json`).
   * Inject a stub in tests to control `rootFallback` without writing files:
   * ```ts
   * loadConfigFn: () => ({ ...DEFAULT_CONFIG, query: { rootFallback: false, rootFilter: [] } })
   * ```
   */
  loadConfigFn?: (wikiRoot: string) => WikiConfig;
}

/**
 * Unified query entry point used by the `wiki query` CLI command.
 *
 * @param opts - Query options.
 * @returns A {@link FallbackQueryResult} with the answer, tier, and formatted label.
 *
 * @remarks
 * - **Local-only mode** (no `treasureRoot`): wraps {@link runQuery} directly
 *   and returns `tier: "local"` for backward compatibility.
 * - **Fallback mode** (`treasureRoot` provided): delegates to
 *   {@link queryWithFallback}, reading `rootFallback` and `rootFilter` from
 *   `wiki.config.json` via {@link loadConfig}.
 */
export async function runQueryMain(
  opts: RunQueryMainOptions,
): Promise<FallbackQueryResult> {
  const { question, localWikiRoot, treasureRoot, runPrompt, isHit, loadConfigFn } = opts;

  if (!treasureRoot) {
    // Legacy local-only mode
    const answer = await runQuery({ question, wikiRoot: localWikiRoot, runPrompt });
    return { answer, tier: "local", formatted: answer };
  }

  // Load rootFallback and rootFilter from the local wiki's config.
  const cfg = (loadConfigFn ?? loadConfig)(localWikiRoot);

  return queryWithFallback({
    question,
    localWikiRoot,
    treasureRoot,
    rootFallback: cfg.query.rootFallback,
    rootFilter:   cfg.query.rootFilter,
    runPrompt,
    isHit,
  });
}

export async function main(): Promise<void> {
  const wikiRoot = resolveWikiRoot(import.meta.url);
  const args = process.argv.slice(2);
  const fileBack = args.includes("--file-back");
  const question = args.filter((a) => a !== "--file-back").join(" ").trim();
  if (!question) {
    process.stderr.write('Usage: node query.js "question" [--file-back]\n');
    process.exitCode = 1;
    return;
  }
  const answer = await runQuery({ question, wikiRoot, fileBack });
  process.stdout.write(`${answer}\n`);
  if (fileBack) {
    const filed = fileBackAnswer({ question, answer, wikiRoot });
    process.stdout.write(`\n[filed -> ${filed}]\n`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    process.stderr.write(`query failed: ${(err as Error).message}\n`);
    process.exitCode = 1;
  });
}
