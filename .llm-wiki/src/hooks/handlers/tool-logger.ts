import { appendBuffer } from "../../capture/buffer.js";
import { mintPid } from "../../capture/pid.js";
import type {
  HandlerContext,
  PostToolUseInput,
} from "../../lib/hook-events.js";

const MAX_DIGEST = 4_000;

/**
 * postToolUse handler — captures tool outcome + truncated LLM-facing digest.
 */
export async function handle(
  input: PostToolUseInput,
  ctx: HandlerContext,
): Promise<null> {
  await appendBuffer(ctx.wikiRoot, input.sessionId, {
    kind: "tool",
    pid: mintPid(input.sessionId, input.timestamp),
    timestamp: input.timestamp,
    toolName: input.toolName,
    success: input.toolResult.resultType === "success",
    digest: input.toolResult.textResultForLlm.slice(0, MAX_DIGEST),
  });
  return null;
}
