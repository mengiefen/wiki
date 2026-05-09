/**
 * Backward-compat bridge: exposes the original `runHeadlessPrompt` function
 * signature via CopilotProvider so existing scripts and tests require no
 * changes. New code should call CopilotProvider.complete() directly.
 */
import { CopilotProvider } from "./copilot-provider.js";
import type { CopilotClientLike } from "./copilot-provider.js";

export interface RunHeadlessPromptOptions {
  /** Optional factory used by tests to inject a fake client. */
  clientFactory?: () => CopilotClientLike;
  /** Optional model override; defaults to whatever Copilot picks. */
  model?: string;
  /**
   * Per-call SDK idle timeout in milliseconds.
   * Defaults to 5 minutes (300 000 ms).
   */
  timeoutMs?: number;
  /**
   * If provided, the wiki root directory. The `onSessionStart` hook reads
   * `knowledge/index.md` and injects it as additional context so every
   * headless session is automatically wiki-aware.
   */
  wikiRoot?: string;
}

export async function runHeadlessPrompt(
  prompt: string,
  options: RunHeadlessPromptOptions = {},
): Promise<string> {
  const provider = new CopilotProvider({
    clientFactory: options.clientFactory,
    wikiRoot: options.wikiRoot,
  });

  const result = await provider.complete(
    { messages: [{ role: "user", content: prompt }] },
    { model: options.model, timeoutMs: options.timeoutMs },
  );

  if (result.stopReason === "error") {
    throw new Error(result.errorMessage ?? "unknown error");
  }
  return result.text;
}
