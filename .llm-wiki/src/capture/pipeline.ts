import { readBuffer } from "./buffer-read.js";
import { classify, type Mode } from "./classify.js";
import { detect, type AhaCandidate } from "./aha-detect.js";
import { writeDryRun, type DryRunCandidate, type DryRunFile } from "./dryrun-writer.js";
import { buildKnowledgeIndex } from "../lib/knowledge-index.js";
import { scoreCandidates, type LinkCandidate } from "../compile/linker.js";
import { validateCitations, type CitationError } from "../lint/citations.js";
import { DEFAULT_CONFIG, type WikiConfig } from "../lib/config.js";

export interface PipelineResult {
  mode: Mode;
  candidates: AhaCandidate[];
  /** Linker suggestions, keyed by candidate PID. */
  links: Record<string, LinkCandidate[]>;
  /** Absolute paths of the dry-run files that were written. */
  dryRunFiles: string[];
  /**
   * Citation errors found in any rendered dry-run body. Empty in the happy
   * path because `auto` links are guaranteed to point at indexed slugs.
   */
  citationErrors: CitationError[];
}

export interface PipelineOptions {
  now: Date;
  config?: WikiConfig;
}

/**
 * End-to-end aha pipeline (P2 — dry-run + linker + citation lint).
 *
 * Steps:
 *   1. Read the per-session capture buffer.
 *   2. Classify the dominant mode.
 *   3. Run the deterministic aha detector + quality gate.
 *   4. Build knowledge index, score linker candidates per evidence.
 *   5. Write each surviving candidate (+ link suggestions) under `_dryrun/`.
 *   6. Validate citations on every rendered body.
 *
 * No LLM call. No write to `knowledge/`.
 */
export async function runAhaPipeline(
  wikiRoot: string,
  sessionId: string,
  options: PipelineOptions,
): Promise<PipelineResult> {
  const config = options.config ?? DEFAULT_CONFIG;
  const buffer = await readBuffer(wikiRoot, sessionId);
  if (buffer.length === 0) {
    return {
      mode: "research",
      candidates: [],
      links: {},
      dryRunFiles: [],
      citationErrors: [],
    };
  }

  const mode = classify(buffer);
  const index = await buildKnowledgeIndex(wikiRoot);
  const candidates = detect(buffer, mode, index);
  const links: Record<string, LinkCandidate[]> = {};
  const dryRunInput: DryRunCandidate[] = candidates.map((cand) => {
    const ranked = scoreCandidates(cand.evidence, index, {
      strategies: config.linker.strategies,
    });
    links[cand.pid] = ranked;
    return { candidate: cand, links: ranked };
  });

  const written = await writeDryRun(wikiRoot, sessionId, dryRunInput, { now: options.now });

  const citationErrors: CitationError[] = [];
  for (const f of written) {
    citationErrors.push(...validateCitations(f.body, index));
  }

  return {
    mode,
    candidates,
    links,
    dryRunFiles: written.map((f: DryRunFile) => f.path),
    citationErrors,
  };
}
