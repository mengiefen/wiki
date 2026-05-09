import { join } from "node:path";
import { spawnDetached } from "../../lib/process.js";
import type {
  HandlerContext,
  SessionEndInput,
} from "../../lib/hook-events.js";

type SpawnFn = (
  command: string,
  args: string[],
  env: Record<string, string>,
) => void;

export type SessionEndContext = HandlerContext & { spawn?: SpawnFn };

/**
 * sessionEnd handler — fires a detached flush worker so Copilot exits
 * immediately while compilation runs in the background.
 */
export async function handle(
  input: SessionEndInput,
  ctx: SessionEndContext,
): Promise<null> {
  const flushScript = join(ctx.wikiRoot, "dist", "scripts", "aha-flush.js");
  const spawn: SpawnFn = ctx.spawn ?? ((cmd, args, env) => {
    spawnDetached(cmd, args, env);
  });
  spawn(
    "node",
    [flushScript, "--session", input.sessionId ?? "unknown", "--promote"],
    { WIKI_INVOKED_BY: "memory_flush", WIKI_ROOT: ctx.wikiRoot },
  );
  return null;
}
