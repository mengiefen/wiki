import { createHash } from "node:crypto";

/**
 * Mint a deterministic 12-char hex Prompt-ID from a sessionId + timestamp pair.
 *
 * Inspired by SPATE-style Prompt-IDs: the same (sessionId, timestamp) always
 * collapses to the same PID, enabling cross-references between captured
 * prompts/tools and downstream wiki claims.
 */
export function mintPid(sessionId: string, timestamp: number): string {
  return createHash("sha256")
    .update(`${sessionId}:${timestamp}`)
    .digest("hex")
    .slice(0, 12);
}
