import { handle as sessionStart } from "../hooks/handlers/session-start.js";
import { handle as sessionEnd } from "../hooks/handlers/session-end.js";
import { handle as promptLogger } from "../hooks/handlers/prompt-logger.js";
import { handle as toolLogger } from "../hooks/handlers/tool-logger.js";
import { handle as preToolGuard } from "../hooks/handlers/pre-tool-guard.js";

export interface BuildWikiHooksOptions {
  wikiRoot: string;
  /**
   * The sessionId to bind into all buffer writes. SDK hook invocations carry
   * their own sessionId via the `invocation` argument, but the JSON-hook stdin
   * shape includes it directly inside `input`. We bind once here so the same
   * pure handlers can be reused across both surfaces without branching.
   */
  sessionId: string;
}

type SDKInvocation = { sessionId: string };

/**
 * Build a hooks object compatible with `client.createSession({ hooks })`.
 *
 * Returns plain async functions so the shim has zero dependency on the SDK
 * type surface — callers are free to upgrade `@github/copilot-sdk` without
 * forcing changes here.
 *
 * Source: hook signatures verified against
 * https://github.com/github/copilot-sdk/blob/main/docs/features/hooks.md
 */
export function buildWikiHooks(opts: BuildWikiHooksOptions) {
  const ctx = { wikiRoot: opts.wikiRoot, now: new Date() };
  const sessionId = opts.sessionId;

  return {
    onSessionStart: async (
      input: { source: string; cwd?: string; timestamp: number; initialPrompt?: string },
      _invocation: SDKInvocation,
    ) => sessionStart({ ...input, cwd: input.cwd ?? "", sessionId } as never, ctx),

    onUserPromptSubmitted: async (
      input: { prompt: string; timestamp: number; cwd?: string },
      _invocation: SDKInvocation,
    ) =>
      promptLogger(
        { prompt: input.prompt, timestamp: input.timestamp, cwd: input.cwd ?? "", sessionId },
        ctx,
      ),

    onPreToolUse: async (
      input: { toolName: string; toolArgs: unknown; timestamp: number; cwd?: string },
      _invocation: SDKInvocation,
    ) =>
      preToolGuard({
        toolName: input.toolName,
        toolArgs: input.toolArgs,
        timestamp: input.timestamp,
        cwd: input.cwd ?? "",
        sessionId,
      }),

    onPostToolUse: async (
      input: {
        toolName: string;
        toolArgs: unknown;
        toolResult: { resultType: "success" | "error"; textResultForLlm: string };
        timestamp: number;
        cwd?: string;
      },
      _invocation: SDKInvocation,
    ) =>
      toolLogger(
        {
          toolName: input.toolName,
          toolArgs: input.toolArgs,
          toolResult: input.toolResult,
          timestamp: input.timestamp,
          cwd: input.cwd ?? "",
          sessionId,
        },
        ctx,
      ),

    onSessionEnd: async (
      input: { reason: "complete" | "error" | "abort" | "timeout" | "user_exit"; timestamp: number; cwd?: string },
      _invocation: SDKInvocation,
    ) =>
      sessionEnd(
        { reason: input.reason, timestamp: input.timestamp, cwd: input.cwd ?? "", sessionId },
        ctx,
      ),

    onErrorOccurred: async (
      _input: { error: string; errorContext: string; recoverable: boolean; timestamp: number },
      _invocation: SDKInvocation,
    ) => null,
  };
}
