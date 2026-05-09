/**
 * Authoritative shapes for GitHub Copilot hook events.
 *
 * Sources (verified via Context7):
 * - JSON hook input/output:
 *   https://docs.github.com/en/copilot/reference/hooks-configuration
 * - SDK hook handler signatures:
 *   https://github.com/github/copilot-sdk/blob/main/docs/features/hooks.md
 *
 * The two surfaces share the same payload shapes; only the transport differs.
 */

export type SessionSource = "startup" | "resume" | "new";

export type SessionEndReason =
  | "complete"
  | "error"
  | "abort"
  | "timeout"
  | "user_exit";

export type ToolResultType = "success" | "error";

export type PermissionDecision = "allow" | "deny" | "ask";

export interface SessionStartInput {
  timestamp: number;
  cwd: string;
  source: SessionSource;
  initialPrompt?: string;
  /** Present in SDK invocation; may be absent in JSON-hook stdin. */
  sessionId?: string;
}

export interface UserPromptSubmittedInput {
  timestamp: number;
  cwd: string;
  sessionId: string;
  prompt: string;
}

export interface PreToolUseInput {
  timestamp: number;
  cwd: string;
  sessionId: string;
  toolName: string;
  /** Tool args are tool-specific; treat as opaque JSON. */
  toolArgs: unknown;
}

export interface PostToolUseInput extends PreToolUseInput {
  toolResult: {
    resultType: ToolResultType;
    textResultForLlm: string;
  };
}

export interface SessionEndInput {
  timestamp: number;
  cwd: string;
  sessionId?: string;
  reason: SessionEndReason;
}

export interface ErrorOccurredInput {
  timestamp: number;
  cwd: string;
  sessionId?: string;
  errorContext: string;
  error: string;
  recoverable: boolean;
}

export interface SessionStartOutput {
  additionalContext?: string;
}

export interface PreToolUseOutput {
  permissionDecision?: PermissionDecision;
  permissionDecisionReason?: string;
}

export type HandlerContext = {
  wikiRoot: string;
  now: Date;
};
