import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { HandlerContext } from "../lib/hook-events.js";
import { DEFAULT_CONFIG, loadConfig, type WikiConfig } from "../lib/config.js";
import { writeDiagnostic } from "../lib/diagnostics.js";
import { bumpToolCount, resetToolCount } from "../capture/watermark.js";
import { handle as sessionStart } from "./handlers/session-start.js";
import { handle as sessionEnd } from "./handlers/session-end.js";
import { handle as promptLogger } from "./handlers/prompt-logger.js";
import { handle as toolLogger } from "./handlers/tool-logger.js";
import { handle as preToolGuard } from "./handlers/pre-tool-guard.js";

export type SpawnFn = (cmd: string, args: string[], env: Record<string, string>) => void;

export type DispatchContext = HandlerContext & {
  /** Effective config; defaults applied if absent. */
  config?: WikiConfig;
  /** Optional spawn injection (testability). */
  sessionEndSpawn?: SpawnFn;
};

const KNOWN_EVENTS = new Set([
  "sessionStart",
  "sessionEnd",
  "userPromptSubmitted",
  "preToolUse",
  "postToolUse",
  "errorOccurred",
]);

/**
 * Single entry point for JSON hooks.
 *
 * Reads a hook event name + stdin JSON payload, routes to the right pure
 * handler, and returns the JSON-serializable output (or null for no-op).
 *
 * Failure mode: any error inside a handler is swallowed and logged to stderr;
 * the function returns null so Copilot never blocks on a wiki bug.
 */
export async function dispatch(
  eventName: string,
  rawInput: string,
  ctx: DispatchContext,
): Promise<unknown> {
  if (!KNOWN_EVENTS.has(eventName)) return null;

  const config = ctx.config ?? DEFAULT_CONFIG;

  let input: Record<string, unknown> = {};
  try {
    if (rawInput && rawInput.trim().length > 0) {
      input = JSON.parse(rawInput);
    }
  } catch (err) {
    await writeDiagnostic(config.diagnostics, ctx.wikiRoot, {
      event: eventName,
      message: `parse error: ${(err as Error).message}`,
    });
    return null;
  }

  try {
    switch (eventName) {
      case "sessionStart":
        return await sessionStart(input as never, ctx);

      case "sessionEnd": {
        if (!config.flush.onSessionEnd) return null;
        const result = await sessionEnd(input as never, {
          ...ctx,
          spawn: ctx.sessionEndSpawn,
        });
        const sid = (input as { sessionId?: string }).sessionId;
        if (sid) {
          await resetToolCount(ctx.wikiRoot, sid).catch(() => undefined);
        }
        return result;
      }

      case "userPromptSubmitted":
        return await promptLogger(input as never, ctx);

      case "postToolUse": {
        const result = await toolLogger(input as never, ctx);
        await maybeWatermarkFlush(input, ctx, config);
        return result;
      }

      case "preToolUse":
        return await preToolGuard(input as never);

      case "errorOccurred":
        return null;

      default:
        return null;
    }
  } catch (err) {
    await writeDiagnostic(config.diagnostics, ctx.wikiRoot, {
      event: eventName,
      message: `handler error: ${(err as Error).message}`,
    });
    return null;
  }
}

async function maybeWatermarkFlush(
  input: Record<string, unknown>,
  ctx: DispatchContext,
  config: WikiConfig,
): Promise<void> {
  const limit = config.flush.watermarkToolCount;
  if (limit === null) return;

  const sid = (input as { sessionId?: string }).sessionId;
  if (!sid) return;

  const count = await bumpToolCount(ctx.wikiRoot, sid);
  if (count < limit) return;

  await sessionEnd(
    {
      timestamp: Date.now(),
      cwd: ctx.wikiRoot,
      sessionId: sid,
      reason: "watermark" as never, // synthetic reason; flush.js logs it verbatim
    },
    { ...ctx, spawn: ctx.sessionEndSpawn },
  );
  await resetToolCount(ctx.wikiRoot, sid).catch(() => undefined);
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function defaultWikiRoot(): string {
  if (process.env.WIKI_ROOT) return resolve(process.env.WIKI_ROOT);
  // dist/hooks/dispatch.js → ../.. = wiki root
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..", "..");
}

export async function main(): Promise<void> {
  const eventName = process.argv[2] ?? "";
  const wikiRoot = defaultWikiRoot();
  const config = safeLoadConfig(wikiRoot);
  const raw = await readStdin();
  const out = await dispatch(eventName, raw, {
    wikiRoot,
    now: new Date(),
    config,
  });
  if (out !== null && out !== undefined) {
    process.stdout.write(JSON.stringify(out));
  }
}

function safeLoadConfig(wikiRoot: string): WikiConfig {
  try {
    return loadConfig(wikiRoot);
  } catch (err) {
    process.stderr.write(`[aha-wiki] config error: ${(err as Error).message}\n`);
    return DEFAULT_CONFIG;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    process.stderr.write(`[aha-wiki] fatal: ${(err as Error).message}\n`);
    process.exit(0); // never block Copilot
  });
}
