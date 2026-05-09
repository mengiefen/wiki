import { appendBuffer } from "../../capture/buffer.js";
import { mintPid } from "../../capture/pid.js";
import type {
  HandlerContext,
  UserPromptSubmittedInput,
} from "../../lib/hook-events.js";

/**
 * userPromptSubmitted handler — appends the prompt to the session buffer.
 * Always returns null (no prompt modification in P0).
 */
export async function handle(
  input: UserPromptSubmittedInput,
  ctx: HandlerContext,
): Promise<null> {
  await appendBuffer(ctx.wikiRoot, input.sessionId, {
    kind: "prompt",
    pid: mintPid(input.sessionId, input.timestamp),
    timestamp: input.timestamp,
    prompt: input.prompt,
  });
  return null;
}
