/**
 * End-to-end smoke test for the SDK integration.
 * Run with: node .llm-wiki/dist/scripts/_smoke.js
 *
 * This actually opens a real CopilotClient session via gh auth and asks it
 * a trivial question. Excluded from the unit-test suite because it costs a
 * Copilot quota unit and requires `gh auth login`.
 */
import { runHeadlessPrompt } from "../lib/copilot.js";

async function main(): Promise<void> {
  const start = Date.now();
  process.stdout.write("Opening Copilot SDK session...\n");
  const out = await runHeadlessPrompt(
    "Reply with the single word: PONG. No punctuation, no explanation.",
  );
  const ms = Date.now() - start;
  process.stdout.write(`\n--- response (${ms}ms) ---\n${out}\n--- end ---\n`);
}

main().catch((err) => {
  process.stderr.write(`smoke failed: ${(err as Error).message}\n${(err as Error).stack ?? ""}\n`);
  process.exit(1);
});
