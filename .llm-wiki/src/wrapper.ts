import { approveAll } from "@github/copilot-sdk";
import type { CommandDefinition, SessionConfig } from "@github/copilot-sdk";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnDetached } from "./lib/process.js";
import { buildAdditionalContext } from "./hooks/session-start.js";

/**
 * Inputs for {@link buildSessionConfig}.
 *
 * Every external side-effect is injected so the entire wiring is unit-testable
 * without ever touching the real Copilot SDK, the filesystem, or the OS.
 */
export interface WrapperDeps {
  wikiRoot: string;
  now: () => Date;
  readContext: (args: { wikiRoot: string; now: Date }) => string;
  getMessages: () => Promise<unknown[]>;
  writeTranscript: (path: string, messages: unknown[]) => void;
  spawn: (cmd: string, args: string[], extraEnv?: Record<string, string>) => void;
  execScript: (cmd: string, args: string[]) => string;
}

/**
 * Construct the {@link SessionConfig} that powers the SDK-driven wiki wrapper.
 *
 * Wires the lifecycle hooks (`onSessionStart`, `onSessionEnd`),
 * registers the wiki slash commands,
 * enables `infiniteSessions` with the PRD-mandated 0.80 background compaction
 * threshold, and applies the {@link approveAll} permission handler.
 */
export function buildSessionConfig(deps: WrapperDeps): SessionConfig {
  // NOTE: do NOT destructure `spawn` here. Reading through `deps.*` at
  // hook-invocation time keeps command and hook wiring testable.
  const { wikiRoot, now, readContext, execScript } = deps;

  const commands: CommandDefinition[] = [
    {
      name: "wiki-query",
      description: "Query the LLM wiki knowledge base",
      handler: async (ctx) => {
        const out = execScript("node", [join(wikiRoot, "dist/scripts/query.js"), ctx.args ?? ""]);
        if (out) {
          process.stdout.write(out);
        }
      },
    },
    {
      name: "wiki-update",
      description: "Compile pending daily logs into wiki articles",
      handler: async () => {
        deps.spawn("node", [join(wikiRoot, "dist/scripts/compile.js")], {});
        process.stdout.write("Wiki compilation started in background.\n");
      },
    },
    {
      name: "wiki-lint",
      description: "Run knowledge-base lint checks (provenance drift + taxonomy)",
      handler: async () => {
        const out = execScript("node", [join(wikiRoot, "dist/scripts/aha-lint.js")]);
        if (out) {
          process.stdout.write(out);
        }
      },
    },
    {
      name: "wiki-flush",
      description: "Flush current session to dry-run and promote eligible candidates",
      handler: async (ctx) => {
        const sid = (ctx.args ?? "").trim() || "unknown";
        deps.spawn(
          "node",
          [join(wikiRoot, "dist/scripts/aha-flush.js"), "--session", sid, "--promote"],
          { WIKI_INVOKED_BY: "wiki-flush", WIKI_ROOT: wikiRoot },
        );
        process.stdout.write(`[wiki-flush] flushing session ${sid}…\n`);
      },
    },
    {
      name: "wiki-report",
      description: "Print today's SPATE overview report",
      handler: async () => {
        const out = execScript("node", [
          join(wikiRoot, "dist/scripts/aha-report.js"),
          "--stdout",
        ]);
        if (out) {
          process.stdout.write(out);
        }
      },
    },
    {
      name: "wiki-ingest",
      description: "Import an external markdown file into the wiki inbox",
      handler: async (ctx) => {
        const path = (ctx.args ?? "").trim();
        if (!path) {
          process.stdout.write("Usage: /wiki-ingest <path-to-file>\n");
          return;
        }
        const out = execScript("node", [join(wikiRoot, "dist/scripts/ingest.js"), path]);
        if (out) {
          process.stdout.write(out);
        }
      },
    },
    {
      name: "wiki-learn",
      description: "Append a validated learning to knowledge/learned/<area>.md",
      handler: async (ctx) => {
        const raw = (ctx.args ?? "").trim();
        const sep = raw.search(/\s/);
        if (sep < 0) {
          process.stdout.write('Usage: /wiki-learn <area> "<learning text>"\n');
          return;
        }
        const area = raw.slice(0, sep);
        const text = raw.slice(sep + 1).trim();
        if (!area || !text) {
          process.stdout.write('Usage: /wiki-learn <area> "<learning text>"\n');
          return;
        }
        const out = execScript("node", [
          join(wikiRoot, "dist/scripts/learn.js"),
          area,
          text,
        ]);
        if (out) {
          process.stdout.write(out);
        }
      },
    },
    {
      name: "wiki-auto-flush",
      description: "Flush a session buffer through the aha pipeline",
      handler: async (ctx) => {
        const sid = ctx.sessionId || (ctx.args ?? "").trim() || "unknown";
        deps.spawn(
          "node",
          [join(wikiRoot, "dist/scripts/aha-flush.js"), "--session", sid, "--promote"],
          { WIKI_INVOKED_BY: "memory_flush", WIKI_ROOT: wikiRoot },
        );
        process.stdout.write(`[wiki-auto-flush] flushing session ${sid}…\n`);
      },
    },
  ];

  return {
    onPermissionRequest: approveAll,
    infiniteSessions: {
      enabled: true,
      backgroundCompactionThreshold: 0.8,
    },
    hooks: {
      onSessionStart: async () => {
        const additionalContext = readContext({ wikiRoot, now: now() });
        if (!additionalContext) {
          return;
        }
        return { additionalContext };
      },
      onSessionEnd: async (_input, invocation) => {
        deps.spawn(
          "node",
          [
            join(wikiRoot, "dist/scripts/aha-flush.js"),
            "--session",
            invocation.sessionId,
            "--promote",
          ],
          { WIKI_INVOKED_BY: "memory_flush", WIKI_ROOT: wikiRoot },
        );
      },
    },
    commands,
  };
}

/**
 * Default factory that wires the production dependencies. Used by the
 * compiled CLI entrypoint (`dist/wrapper.js`).
 */
export function defaultDeps(wikiRoot = ".llm-wiki"): WrapperDeps {
  return {
    wikiRoot,
    now: () => new Date(),
    readContext: ({ wikiRoot: root, now: ts }) => buildAdditionalContext({ wikiRoot: root, now: ts }),
    // Retained for compatibility with older transcript-based commands/tests.
    getMessages: async () => [],
    writeTranscript: (path, messages) =>
      writeFileSync(
        path,
        JSON.stringify(
          messages.map((m) => (m as { data?: unknown }).data ?? m),
          null,
          2,
        ),
        "utf8",
      ),
    spawn: (cmd, args, extraEnv = {}) => spawnDetached(cmd, args, extraEnv),
    execScript: (cmd, args) => {
      const { execFileSync } = require("node:child_process") as typeof import("node:child_process");
      return execFileSync(cmd, args, { encoding: "utf8" });
    },
  };
}

/**
 * CLI entrypoint: bootstraps a real `CopilotClient`, creates a session with
 * the wiki hooks/commands, and waits for the user to exit.
 *
 * Run via `node .llm-wiki/dist/wrapper.js`.
 */
export async function main(): Promise<void> {
  const { CopilotClient } = await import("@github/copilot-sdk");
  const wikiRoot = process.env.WIKI_ROOT ?? ".llm-wiki";
  const deps = defaultDeps(wikiRoot);

  const client = new CopilotClient();
  await client.start();

  const session = await client.createSession(buildSessionConfig(deps));
  deps.getMessages = async () => (await session.getMessages()) as unknown[];

  process.stdout.write(`Wiki session started: ${session.sessionId}\n`);
  process.stdout.write(`Workspace: ${session.workspacePath}\n`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    process.stderr.write(`wrapper failed: ${(err as Error).message}\n`);
    process.exitCode = 1;
  });
}
