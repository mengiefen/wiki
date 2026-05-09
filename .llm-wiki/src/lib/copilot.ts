/**
 * @deprecated Backward-compat shim. New code should use CopilotProvider directly
 * via provider-factory.ts. This module re-exports everything callers relied on
 * so existing tests and scripts continue to compile and run unchanged.
 */
export type { CopilotClientLike } from "./providers/copilot-provider.js";
export type { RunHeadlessPromptOptions } from "./providers/copilot-compat.js";
export { runHeadlessPrompt } from "./providers/copilot-compat.js";
