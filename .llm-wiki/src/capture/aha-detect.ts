import type { BufferEntry } from "./buffer.js";
import type { Mode } from "./classify.js";
import type { KnowledgeIndex } from "../lib/knowledge-index.js";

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

/** Minimum slug length for a term to be considered a novel_term candidate. */
const MIN_TERM_LEN = 3;

/** Backtick code span: `term` or `multi word term`. */
const BACKTICK_SPAN = /`([^`]+)`/g;

/** CamelCase compound — two or more capitalised word segments run together. */
const CAMEL_COMPOUND = /\b(?:[A-Z][a-z0-9]+){2,}\b/g;

/** Normalise a raw term to a wiki slug (matches KnowledgeIndex key convention). */
function termToSlug(term: string): string {
  return term
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2") // split CamelCase boundaries
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/, "");
}

/** Extract candidate terms from a prompt string, in priority order. */
function extractTerms(prompt: string): string[] {
  const found: string[] = [];

  // Tier 1 — backtick spans (highest confidence)
  for (const m of prompt.matchAll(BACKTICK_SPAN)) {
    const term = (m[1] ?? "").trim();
    if (term) found.push(term);
  }
  if (found.length > 0) return found;

  // Tier 2 — CamelCase compounds
  for (const m of prompt.matchAll(CAMEL_COMPOUND)) {
    found.push(m[0]);
  }
  return found;
}
const TEST_TOOLS = new Set([
  "test", "vitest", "jest", "mocha", "pytest", "cargo", "rspec",
]);

function isTestTool(name: string): boolean {
  return TEST_TOOLS.has(name.toLowerCase());
}

/**
 * Deterministic aha detector.
 *
 * Scans the per-session buffer for four signals:
 *
 * 1. **error_to_fix** — a failing non-test tool followed by the next
 *    successful call of the same tool family.
 * 2. **decision_verb** — a prompt containing decision verbs ("decided",
 *    "chose", "prefer", "will use", "rejected").
 * 3. **test_pass_after_fail** — a test-runner tool (vitest, jest, pytest…)
 *    transitions from failing to passing within the session.
 * 4. **novel_term** — a backtick-wrapped code span or CamelCase compound
 *    entity that is absent from the knowledge index.
 *
 * A trivial **quality gate** discards candidates whose evidence has fewer
 * than 20 non-whitespace characters; this kills the bulk of "ok" / "done"
 * noise without an LLM call.
 *
 * `index` is optional — when omitted, all extracted terms are treated as
 * novel (useful in tests or when no knowledge base exists yet).
 *
 * No LLM is invoked here. Confirmation is a separate downstream step.
 */
export function detect(buffer: BufferEntry[], mode: Mode, index?: KnowledgeIndex): AhaCandidate[] {
  const candidates: AhaCandidate[] = [];

  errorToFix(buffer, mode, candidates);
  decisionVerb(buffer, mode, candidates);
  testPassAfterFail(buffer, mode, candidates);
  novelTerm(buffer, mode, candidates, index);

  return candidates.filter((c) => c.evidence.trim().length >= MIN_EVIDENCE_LEN);
}

function errorToFix(buffer: BufferEntry[], mode: Mode, out: AhaCandidate[]): void {
  const seenFailures = new Set<string>();
  for (let i = 0; i < buffer.length; i++) {
    const failure = buffer[i];
    if (failure.kind !== "tool" || failure.success) continue;
    if (isTestTool(failure.toolName)) continue; // test tools handled by testPassAfterFail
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

function novelTerm(
  buffer: BufferEntry[],
  mode: Mode,
  out: AhaCandidate[],
  index: KnowledgeIndex | undefined,
): void {
  const seenSlugs = new Set<string>();

  for (const entry of buffer) {
    if (entry.kind !== "prompt") continue;
    const terms = extractTerms(entry.prompt);
    for (const term of terms) {
      const slug = termToSlug(term);
      if (slug.length < MIN_TERM_LEN) continue;
      if (seenSlugs.has(slug)) continue;
      if (index !== undefined && isKnown(slug, index)) continue;

      seenSlugs.add(slug);
      out.push({
        pid: entry.pid,
        evidencePid: entry.pid,
        mode,
        signal: "novel_term",
        evidence: entry.prompt.slice(0, MAX_EVIDENCE_LEN),
      });
    }
  }
}

function isKnown(slug: string, index: KnowledgeIndex): boolean {
  if (index.has(slug)) return true;
  for (const entry of index.values()) {
    if (entry.aliases.includes(slug)) return true;
  }
  return false;
}

function testPassAfterFail(buffer: BufferEntry[], mode: Mode, out: AhaCandidate[]): void {
  const seenFailures = new Set<string>();
  for (let i = 0; i < buffer.length; i++) {
    const failure = buffer[i];
    if (failure.kind !== "tool" || failure.success) continue;
    if (!isTestTool(failure.toolName)) continue;
    if (seenFailures.has(failure.pid)) continue;

    for (let j = i + 1; j < buffer.length; j++) {
      const candidate = buffer[j];
      if (candidate.kind !== "tool" || !candidate.success) continue;
      if (!isTestTool(candidate.toolName)) continue;

      out.push({
        pid: candidate.pid,
        evidencePid: failure.pid,
        mode,
        signal: "test_pass_after_fail",
        evidence: candidate.digest.slice(0, MAX_EVIDENCE_LEN),
      });
      seenFailures.add(failure.pid);
      break;
    }
  }
}

function sameToolFamily(a: string, b: string): boolean {
  // Coarse family: identical tool name, or both belong to the bash/edit cluster.
  if (a === b) return true;
  const family = (name: string): string => name.toLowerCase().split(/[_-]/, 1)[0] ?? name;
  return family(a) === family(b);
}
