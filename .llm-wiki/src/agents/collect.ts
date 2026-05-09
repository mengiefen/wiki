/**
 * collect.ts — Orchestrates all four agent adapters in a single collect run.
 *
 * Called by memory-collect.ts CLI and can be imported directly by any script
 * that needs to ingest all agent history.
 */

import type { AgentMemoryDB } from "./memory-db.js";
import type { MemoryConfig, MemoryIngestResult } from "./types.js";
import { ingestClaude } from "./adapters/claude-adapter.js";
import { ingestCodex } from "./adapters/codex-adapter.js";
import { ingestGemini } from "./adapters/gemini-adapter.js";
import { ingestCopilot } from "./adapters/copilot-adapter.js";

/**
 * Runs all four adapters sequentially and returns one result per adapter.
 * Each adapter handles its own ENOENT errors gracefully — a missing history
 * directory never fails the whole collect run.
 *
 * @param db          - Open AgentMemoryDB instance.
 * @param config      - Project identity from the .harness file.
 * @param projectPath - Absolute path to the project root.
 * @param wikiRoot    - Absolute path to the .llm-wiki directory.
 * @returns Array of four MemoryIngestResult objects (one per adapter).
 */
export async function collectAll(
  db: AgentMemoryDB,
  config: MemoryConfig,
  projectPath: string,
  wikiRoot: string,
): Promise<MemoryIngestResult[]> {
  const results: MemoryIngestResult[] = [];

  const adapters: Array<() => MemoryIngestResult> = [
    () => ingestClaude(db, config, projectPath),
    () => ingestCodex(db, config, projectPath),
    () => ingestGemini(db, config, projectPath),
    () => ingestCopilot(db, config, wikiRoot),
  ];

  for (const run of adapters) {
    try {
      results.push(run());
    } catch (err) {
      const adapter = results.length === 0
        ? "claude"
        : results.length === 1
          ? "codex"
          : results.length === 2
            ? "gemini"
            : "copilot";
      results.push({
        adapter,
        sessions_added: 0,
        events_added: 0,
        skipped: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return results;
}
