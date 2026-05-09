/**
 * session-end — post-session wiki capture hook
 *
 * Equivalent of claude-memory-compiler's `session-end.py` hook, adapted for
 * the GitHub Copilot SDK.
 *
 * Usage:
 *   node dist/scripts/session-end.js                   # auto-detect latest transcript
 *   node dist/scripts/session-end.js --transcript <path>  # explicit path
 *   node dist/scripts/session-end.js --no-compile      # skip auto-compile step
 *
 * What it does:
 *   1. Locates the most recently modified VS Code Copilot chat transcript
 *      (.jsonl) under ~/Library/Application Support/Code.../User/workspaceStorage/
 *   2. Converts the JSONL format to readable Markdown (user/assistant turns)
 *   3. Writes it to a temp file and calls runFlush() to extract key decisions
 *      into today's daily log
 *   4. If the local hour is >= 18 (6 PM) — or --compile flag is passed —
 *      also runs compile() to promote daily logs into concept articles
 *
 * Recursion guard: honours WIKI_INVOKED_BY=memory_flush so that running this
 * script inside a flush/compile session does not trigger itself again.
 */

import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { runFlush } from "./flush.js";
import { runCompile } from "./compile.js";
import { resolveWikiRoot } from "../lib/wiki-root.js";

// ─── JSONL transcript → readable Markdown ────────────────────────────────────

interface TranscriptEntry {
  type?: string;
  role?: string;
  data?: {
    content?: string | Array<{ type: string; text?: string }>;
    messageId?: string;
  };
  content?: string | Array<{ type: string; text?: string }>;
  text?: string;
}

function jsonlToMarkdown(jsonlContent: string): string {
  const lines = jsonlContent.split("\n").filter((l) => l.trim());
  const turns: string[] = [];

  for (const line of lines) {
    let entry: TranscriptEntry;
    try {
      entry = JSON.parse(line) as TranscriptEntry;
    } catch {
      continue;
    }

    // VS Code Copilot chat format: { type: "user.message" | "assistant.message", data: { content } }
    const entryType = entry.type ?? "";
    let role = "";
    if (entryType === "user.message") role = "User";
    else if (entryType === "assistant.message") role = "Assistant";
    // Legacy flat format: { role: "user" | "assistant", content }
    else if (entry.role === "user") role = "User";
    else if (entry.role === "assistant") role = "Assistant";
    else continue;

    const rawContent = entry.data?.content ?? entry.content ?? entry.text ?? "";
    let text = "";
    if (typeof rawContent === "string") {
      text = rawContent;
    } else if (Array.isArray(rawContent)) {
      text = rawContent
        .filter((p) => p.type === "text" && p.text)
        .map((p) => p.text ?? "")
        .join("\n");
    }

    if (!text.trim()) continue;
    turns.push(`**${role}**\n\n${text.trim()}`);
  }

  return turns.join("\n\n---\n\n");
}

// ─── Transcript discovery ─────────────────────────────────────────────────────

/**
 * Find the most recently modified `.jsonl` transcript under VS Code's
 * workspace storage directory. Works for both `Code` and `Code - Insiders`.
 */
function findLatestTranscript(): string | null {
  const variants = ["Code - Insiders", "Code", "Code - OSS"];
  for (const variant of variants) {
    const base = join(
      homedir(),
      "Library",
      "Application Support",
      variant,
      "User",
      "workspaceStorage",
    );
    if (!existsSync(base)) continue;

    let latest: { path: string; mtime: number } | null = null;

    for (const workspaceHash of readdirSync(base)) {
      const transcriptsDir = join(
        base,
        workspaceHash,
        "GitHub.copilot-chat",
        "transcripts",
      );
      if (!existsSync(transcriptsDir)) continue;

      for (const file of readdirSync(transcriptsDir)) {
        if (!file.endsWith(".jsonl")) continue;
        const fullPath = join(transcriptsDir, file);
        const mtime = statSync(fullPath).mtimeMs;
        if (!latest || mtime > latest.mtime) {
          latest = { path: fullPath, mtime };
        }
      }
    }

    if (latest) return latest.path;
  }
  return null;
}

// ─── Entry point ─────────────────────────────────────────────────────────────

export async function main(): Promise<void> {
  if (process.env.WIKI_INVOKED_BY === "memory_flush") {
    process.stderr.write("[session-end] skipped (recursion guard)\n");
    return;
  }

  const argv = process.argv.slice(2);
  const forceCompile = argv.includes("--compile");
  const skipCompile = argv.includes("--no-compile");

  // Resolve transcript path
  let transcriptPath: string | undefined;
  const tIdx = argv.indexOf("--transcript");
  if (tIdx >= 0) {
    transcriptPath = argv[tIdx + 1];
  } else {
    const found = findLatestTranscript();
    if (!found) {
      process.stderr.write(
        "[session-end] Could not find a VS Code Copilot transcript.\n" +
          "  Pass --transcript <path> to specify one explicitly.\n",
      );
      process.exitCode = 1;
      return;
    }
    transcriptPath = found;
    process.stderr.write(`[session-end] Using transcript: ${transcriptPath}\n`);
  }

  if (!existsSync(transcriptPath)) {
    process.stderr.write(`[session-end] Transcript not found: ${transcriptPath}\n`);
    process.exitCode = 1;
    return;
  }

  // Convert JSONL → readable Markdown in a temp file
  const raw = readFileSync(transcriptPath, "utf8");
  const markdown = jsonlToMarkdown(raw);
  if (!markdown.trim()) {
    process.stderr.write("[session-end] Transcript is empty or has no readable turns.\n");
    return;
  }

  const tmpPath = join(tmpdir(), `wiki-session-${Date.now()}.md`);
  writeFileSync(tmpPath, markdown, "utf8");

  const wikiRoot = resolveWikiRoot(import.meta.url);

  // Step 1: flush → extract decisions into daily log
  process.stderr.write("[session-end] Flushing transcript into daily log…\n");
  await runFlush({ transcriptPath: tmpPath, wikiRoot });
  process.stderr.write("[session-end] Flush complete.\n");

  // Step 2: compile if after 6 PM or --compile flag
  const hour = new Date().getHours();
  const shouldCompile = forceCompile || (!skipCompile && hour >= 18);
  if (shouldCompile) {
    process.stderr.write("[session-end] Running compile (end-of-day or --compile flag)…\n");
    await runCompile({ wikiRoot });
    process.stderr.write("[session-end] Compile complete.\n");
  }
}

await main();
