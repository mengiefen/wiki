import type { BufferEntry } from "./buffer.js";
import type { Mode } from "./classify.js";

export type AhaSignal = "error_to_fix" | "decision_verb" | "novel_term" | "test_pass_after_fail";

export interface AhaCandidate {
  /** PID of the entry that contains the resolution / decision. */
  pid: string;
  /** PID of the originating evidence (e.g. the failing tool call). */
  evidencePid: string;
  mode: Mode;
  signal: AhaSignal;
  /** ≤200 chars context snippet that justifies the candidate. */
  evidence: string;
}

const DECISION_VERBS = /\b(decided|chose|prefer|will\s+use|reject(?:ed)?)\b/i;
const MIN_EVIDENCE_LEN = 20;
const MAX_EVIDENCE_LEN = 200;

/**
 * Deterministic aha detector.
 *
 * Scans the per-session buffer for two cheap signals (more added later):
 *
 * 1. **error_to_fix** — a failing tool followed by the next successful tool
 *    call of the same name family. Emits one candidate per failure.
 * 2. **decision_verb** — a prompt containing decision verbs ("decided",
 *    "chose", "prefer", "will use", "rejected").
 *
 * A trivial **quality gate** discards candidates whose evidence has fewer
 * than 20 non-whitespace characters; this kills the bulk of "ok" / "done"
 * noise without an LLM call.
 *
 * No LLM is invoked here. Confirmation is a separate downstream step.
 */
export function detect(buffer: BufferEntry[], mode: Mode): AhaCandidate[] {
  const candidates: AhaCandidate[] = [];

  errorToFix(buffer, mode, candidates);
  decisionVerb(buffer, mode, candidates);

  return candidates.filter((c) => c.evidence.trim().length >= MIN_EVIDENCE_LEN);
}

function errorToFix(buffer: BufferEntry[], mode: Mode, out: AhaCandidate[]): void {
  const seenFailures = new Set<string>();
  for (let i = 0; i < buffer.length; i++) {
    const failure = buffer[i];
    if (failure.kind !== "tool" || failure.success) continue;
    if (seenFailures.has(failure.pid)) continue;

    for (let j = i + 1; j < buffer.length; j++) {
      const candidate = buffer[j];
      if (candidate.kind !== "tool" || !candidate.success) continue;
      if (!sameToolFamily(failure.toolName, candidate.toolName)) continue;

      out.push({
        pid: candidate.pid,
        evidencePid: failure.pid,
        mode,
        signal: "error_to_fix",
        evidence: candidate.digest.slice(0, MAX_EVIDENCE_LEN),
      });
      seenFailures.add(failure.pid);
      break;
    }
  }
}

function decisionVerb(buffer: BufferEntry[], mode: Mode, out: AhaCandidate[]): void {
  for (const entry of buffer) {
    if (entry.kind !== "prompt") continue;
    if (!DECISION_VERBS.test(entry.prompt)) continue;
    out.push({
      pid: entry.pid,
      evidencePid: entry.pid,
      mode,
      signal: "decision_verb",
      evidence: entry.prompt.slice(0, MAX_EVIDENCE_LEN),
    });
  }
}

function sameToolFamily(a: string, b: string): boolean {
  // Coarse family: identical tool name, or both belong to the bash/edit cluster.
  if (a === b) return true;
  const family = (name: string): string => name.toLowerCase().split(/[_-]/, 1)[0] ?? name;
  return family(a) === family(b);
}
