/**
 * src/cli/main.ts
 *
 * Unified `wiki` CLI — built with Commander.
 *
 * All sub-commands delegate to the same underlying functions that the
 * individual `dist/scripts/*.js` files use. No logic lives here; this
 * module only handles argument parsing and output formatting.
 *
 * Two entry points:
 *   • `buildProgram(deps)` — exported factory used by tests (deps injected).
 *   • Bottom of file: `buildProgram(realDeps).parseAsync(process.argv)`.
 */

import { Command } from "commander";
import { ok, err, warn, spin, dim } from "./ui.js";
import { resolveWikiRoot } from "../lib/wiki-root.js";
import { resolveTreasureRoot, treasureRootValid } from "../lib/treasure-root.js";
import { resolve, join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";

// --- Script functions -------------------------------------------------------
import {
  runStructuralLint,
  runLlmContradictionLint,
  type LintIssue,
} from "../scripts/lint.js";
import { runCompile } from "../scripts/compile.js";
import { runIngest } from "../scripts/ingest.js";
import { runLearn } from "../scripts/learn.js";
import { runQueryMain, type RunQueryMainOptions } from "../scripts/query.js";
import { runFlush, runInboxFlush } from "../scripts/flush.js";
import { buildSpateReport, renderSpateReport } from "../reports/spate.js";
import { initLocal, initRoot } from "../scripts/wiki-init.js";
import { lintKnowledgeDir } from "../lint/knowledge-lint.js";
import { runVoice } from "../scripts/voice.js";

// ---------------------------------------------------------------------------
// Dependency injection interface
// ---------------------------------------------------------------------------

/**
 * All external functions that `buildProgram` calls.
 * Injected at runtime from real modules; replaced with vi.fn() in tests.
 */
export interface CliDeps {
  wikiRoot: string;
  treasureRoot: string;
  initLocal: typeof initLocal;
  initRoot: typeof initRoot;
  runStructuralLint: typeof runStructuralLint;
  runLlmContradictionLint: typeof runLlmContradictionLint;
  lintKnowledgeDir: typeof lintKnowledgeDir;
  runCompile: typeof runCompile;
  runIngest: typeof runIngest;
  runLearn: typeof runLearn;
  runQueryMain: typeof runQueryMain;
  runFlush: typeof runFlush;
  runInboxFlush: typeof runInboxFlush;
  buildSpateReport: typeof buildSpateReport;
  renderSpateReport: typeof renderSpateReport;
  runVoice: typeof runVoice;
}

// ---------------------------------------------------------------------------
// Program factory
// ---------------------------------------------------------------------------

export function buildProgram(deps: CliDeps): Command {
  const {
    wikiRoot,
    treasureRoot,
  } = deps;

  const program = new Command("wiki")
    .version("0.1.0")
    .description(
      "copilot-memory-wiki — local + global knowledge for coding agents",
    )
    .allowUnknownOption(false);

  // ── init ──────────────────────────────────────────────────────────────────
  program
    .command("init")
    .description("Scaffold local .llm-wiki/ or the global ~/uV/treasure/ root")
    .option("--root", "scaffold the global treasure root instead of local wiki")
    .action(async (opts: { root?: boolean }) => {
      if (opts.root) {
        const s = spin("Initialising treasure root…");
        try {
          const result = deps.initRoot(treasureRoot);
          s.succeed(ok(`treasure root ready: ${treasureRoot}`));
          if (result.dirsCreated.length > 0) {
            process.stdout.write(
              `  ${dim(`created ${result.dirsCreated.length} director${result.dirsCreated.length === 1 ? "y" : "ies"}`)}\n`,
            );
          }
        } catch (e) {
          s.fail(err((e as Error).message));
          process.exitCode = 1;
        }
      } else {
        const localRoot = resolve(process.cwd(), ".llm-wiki");
        const s = spin("Initialising wiki root…");
        try {
          const result = deps.initLocal(localRoot);
          s.succeed(ok(`wiki root ready: ${localRoot}`));
          if (result.dirsCreated.length > 0) {
            process.stdout.write(
              `  ${dim(`created ${result.dirsCreated.length} director${result.dirsCreated.length === 1 ? "y" : "ies"}`)}\n`,
            );
          }
          if (result.configCreated) {
            process.stdout.write(`  ${dim("wrote wiki.config.json")}\n`);
          }
        } catch (e) {
          s.fail(err((e as Error).message));
          process.exitCode = 1;
        }
      }
    });

  // ── query ─────────────────────────────────────────────────────────────────
  program
    .command("query")
    .description("Search knowledge (local-first, root fallback)")
    .argument("<question>", "the question to answer")
    .option("--file-back", "persist the Q&A pair as a wiki article")
    .action(async (question: string, _opts: { fileBack?: boolean }) => {
      const hasRoot = treasureRootValid(treasureRoot);
      const s = spin("Querying knowledge…");
      try {
        const result = await deps.runQueryMain({
          question,
          localWikiRoot: wikiRoot,
          treasureRoot: hasRoot ? treasureRoot : undefined,
        } as RunQueryMainOptions);
        s.stop();
        process.stdout.write(`${result.formatted}\n`);
      } catch (e) {
        s.fail(err((e as Error).message));
        process.exitCode = 1;
      }
    });

  // ── flush ─────────────────────────────────────────────────────────────────
  program
    .command("flush")
    .description("Flush a session transcript or inbox into the daily log")
    .option("--transcript <path>", "path to the session transcript to flush")
    .option("--inbox", "flush all files in the inbox/ directory")
    .action(async (opts: { transcript?: string; inbox?: boolean }) => {
      const s = spin("Flushing…");
      try {
        if (opts.inbox) {
          await deps.runInboxFlush({ wikiRoot });
          s.succeed(ok("inbox flushed"));
        } else if (opts.transcript) {
          await deps.runFlush({ transcriptPath: opts.transcript, wikiRoot });
          s.succeed(ok("transcript flushed"));
        } else {
          s.fail(err("specify --transcript <path> or --inbox"));
          process.exitCode = 1;
        }
      } catch (e) {
        s.fail(err((e as Error).message));
        process.exitCode = 1;
      }
    });

  // ── lint ──────────────────────────────────────────────────────────────────
  program
    .command("lint")
    .description("Run knowledge-base lint checks")
    .option("--structural-only", "skip the LLM contradiction check")
    .option("--strict", "exit 1 on any violations")
    .action(async (opts: { structuralOnly?: boolean; strict?: boolean }) => {
      const s = spin("Linting knowledge/…");
      const issues: LintIssue[] = deps.runStructuralLint(wikiRoot);

      // Knowledge-file lint (provenance drift, type, lifecycle, scope:global gate).
      // Runs unconditionally — it is file-based, not LLM-based.
      const knowledgeErrors = await deps.lintKnowledgeDir(wikiRoot);
      for (const e of knowledgeErrors) {
        issues.push({
          check: e.rule,
          message: `${e.file.split("/").slice(-2).join("/")}: ${e.message}`,
        });
      }

      if (!opts.structuralOnly) {
        try {
          const llm = await deps.runLlmContradictionLint(wikiRoot);
          issues.push(...llm);
        } catch (e) {
          issues.push({
            check: "contradiction",
            message: `LLM check failed: ${(e as Error).message}`,
          });
        }
      }

      if (issues.length === 0) {
        s.succeed(ok("knowledge/ clean"));
      } else {
        s.stop();
        for (const issue of issues) {
          process.stdout.write(
            `${err(`[${issue.check}] ${issue.message}`)}\n`,
          );
        }
        if (opts.strict) process.exitCode = 1;
      }
    });

  // ── report ────────────────────────────────────────────────────────────────
  program
    .command("report")
    .description("Print today's SPATE knowledge summary")
    .option("--stdout", "print to stdout instead of writing a daily file")
    .action(async (opts: { stdout?: boolean }) => {
      const s = spin("Building report…");
      try {
        const report = await deps.buildSpateReport(wikiRoot, new Date());
        const md = deps.renderSpateReport(report);
        s.stop();
        if (opts.stdout) {
          process.stdout.write(md);
        } else {
          const dailyDir = join(wikiRoot, "daily");
          await mkdir(dailyDir, { recursive: true });
          const outPath = join(dailyDir, `${report.date}-spate.md`);
          await writeFile(outPath, md, "utf8");
          process.stdout.write(ok(`wrote ${outPath}`) + "\n");
        }
      } catch (e) {
        s.fail(err((e as Error).message));
        process.exitCode = 1;
      }
    });

  // ── learn ─────────────────────────────────────────────────────────────────
  program
    .command("learn")
    .description("Append a validated learning to knowledge/learned/")
    .argument("<area>", "knowledge area (e.g. react, testing, architecture)")
    .argument("<text>", "the learning text to record")
    .action((area: string, text: string) => {
      try {
        const dest = deps.runLearn({ area, text, wikiRoot });
        process.stdout.write(ok(`learned → ${dest}`) + "\n");
      } catch (e) {
        process.stderr.write(err((e as Error).message) + "\n");
        process.exitCode = 1;
      }
    });

  // ── ingest ────────────────────────────────────────────────────────────────
  program
    .command("ingest")
    .description("Import an external Markdown file into the inbox/")
    .argument("<path>", "path to the Markdown file to ingest")
    .action((sourcePath: string) => {
      try {
        const dest = deps.runIngest({ sourcePath, wikiRoot });
        process.stdout.write(ok(`ingested → ${dest}`) + "\n");
      } catch (e) {
        process.stderr.write(err((e as Error).message) + "\n");
        process.exitCode = 1;
      }
    });

  // ── compile ───────────────────────────────────────────────────────────────
  program
    .command("compile")
    .description("Compile daily logs into knowledge articles")
    .option("--all", "process all daily logs, not just today's")
    .action(async (opts: { all?: boolean }) => {
      const s = spin("Compiling knowledge…");
      try {
        await deps.runCompile({ wikiRoot, all: opts.all ?? false });
        s.succeed(ok("compile complete"));
      } catch (e) {
        s.fail(err((e as Error).message));
        process.exitCode = 1;
      }
    });

  // ── voice ─────────────────────────────────────────────────────────────────
  program
    .command("voice")
    .description("Offline voice capture and transcription via cdd-voice")
    .option("--enroll <name>", "enroll a new speaker (records 10 seconds)")
    .option("--speakers", "list enrolled speakers as JSON")
    .option("--model <name>", "whisper model: tiny.en | base.en | small.en", "tiny.en")
    .option("--max-secs <n>", "maximum recording time in seconds", "30")
    .option("--silence-ms <n>", "silence duration before stopping (ms)", "1500")
    .option("--output <fmt>", "output format: text | json", "text")
    .option("--transcribe <path>", "transcribe a WAV file instead of live mic")
    .action(async (opts: {
      enroll?: string;
      speakers?: boolean;
      model?: string;
      maxSecs?: string;
      silenceMs?: string;
      output?: string;
      transcribe?: string;
    }) => {
      try {
        await deps.runVoice({
          enroll: opts.enroll,
          speakers: opts.speakers,
          model: opts.model as "tiny.en" | "base.en" | "small.en" | undefined,
          maxSecs: opts.maxSecs !== undefined ? parseInt(opts.maxSecs, 10) : undefined,
          silenceMs: opts.silenceMs !== undefined ? parseInt(opts.silenceMs, 10) : undefined,
          output: opts.output as "text" | "json" | undefined,
          transcribe: opts.transcribe,
        });
      } catch (e) {
        process.stderr.write(err((e as Error).message) + "\n");
        process.exitCode = 1;
      }
    });

  return program;
}

// ---------------------------------------------------------------------------
// Real-deps entry point (CLI invocation)
// ---------------------------------------------------------------------------

const realDeps: CliDeps = {
  wikiRoot:              resolveWikiRoot(import.meta.url),
  treasureRoot:          resolveTreasureRoot(),
  initLocal,
  initRoot,
  runStructuralLint,
  runLlmContradictionLint,
  lintKnowledgeDir,
  runCompile,
  runIngest,
  runLearn,
  runQueryMain,
  runFlush,
  runInboxFlush,
  buildSpateReport,
  renderSpateReport,
  runVoice,
};

if (import.meta.url === `file://${process.argv[1]}`) {
  buildProgram(realDeps).parseAsync(process.argv).catch((e) => {
    process.stderr.write(err((e as Error).message) + "\n");
    process.exitCode = 1;
  });
}
