import type { PreToolUseInput, PreToolUseOutput } from "../../lib/hook-events.js";

const DENY_PATTERNS: RegExp[] = [
  /\brm\s+-rf\s+\/(?!\S)/, // rm -rf / (root)
  /\brm\s+-rf\s+\/\s/,
  /\bgit\s+push\s+--force\s+origin\s+main\b/,
  /\bgit\s+push\s+-f\s+origin\s+main\b/,
];

function extractCommand(toolArgs: unknown): string | null {
  if (toolArgs && typeof toolArgs === "object" && "command" in toolArgs) {
    const cmd = (toolArgs as { command?: unknown }).command;
    return typeof cmd === "string" ? cmd : null;
  }
  return null;
}

/**
 * preToolUse handler — denies a small allowlist of catastrophic shell commands.
 * Default is allow (returns `{}`) so Copilot is never blocked unnecessarily.
 */
export async function handle(input: PreToolUseInput): Promise<PreToolUseOutput> {
  if (input.toolName !== "bash") return {};

  const cmd = extractCommand(input.toolArgs);
  if (!cmd) return {};

  if (DENY_PATTERNS.some((re) => re.test(cmd))) {
    return {
      permissionDecision: "deny",
      permissionDecisionReason: "aha-wiki guard blocked destructive command",
    };
  }
  return {};
}
