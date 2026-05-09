import type { KnowledgeIndex } from "../lib/knowledge-index.js";
import type { LinkerStrategy } from "../lib/config.js";

export type LinkAction = "auto" | "auto-flag" | "review" | "skip";

export interface LinkCandidate {
  target: string;
  /** 0-100. */
  score: number;
  action: LinkAction;
  /** Which strategy produced this candidate. */
  strategy: LinkerStrategy;
  /** The literal alias / slug / token bag that matched. */
  matchedTerm: string;
}

export interface LinkerOptions {
  strategies: LinkerStrategy[];
}

const ALIAS_SLUG_SCORE = 96;
const ALIAS_NAMED_SCORE = 88;
const NER_SCORE = 78;
const COOCCURRENCE_MAX = 80;
const STOPWORDS = new Set([
  "the",
  "and",
  "a",
  "an",
  "of",
  "to",
  "in",
  "is",
  "we",
  "i",
  "for",
  "on",
  "with",
  "this",
  "that",
  "it",
  "as",
  "be",
  "by",
  "at",
  "or",
  "from",
  "but",
  "are",
  "was",
  "were",
  "have",
  "has",
  "had",
  "not",
  "our",
]);

/**
 * Map a 0-100 score to the four-tier link action documented in the plan
 * (§10): ≥95 auto · ≥85 auto-flag · ≥70 review · <70 skip.
 */
export function decideLink(score: number): LinkAction {
  if (score >= 95) return "auto";
  if (score >= 85) return "auto-flag";
  if (score >= 70) return "review";
  return "skip";
}

/**
 * Score every knowledge entry against `evidence`. Returns one candidate per
 * matched entry, sorted by score descending. Strategies are evaluated in
 * the order given by `options.strategies`; duplicates collapse to the
 * highest-scoring instance.
 *
 * `bodies` is an optional slug → markdown map used only by the
 * "co-occurrence" strategy. Pass `undefined` to skip that strategy
 * implicitly.
 */
export function scoreCandidates(
  evidence: string,
  index: KnowledgeIndex,
  options: LinkerOptions,
  bodies?: Record<string, string>,
): LinkCandidate[] {
  if (index.size === 0) return [];

  const merged = new Map<string, LinkCandidate>();

  for (const strategy of options.strategies) {
    if (strategy === "alias") {
      for (const c of aliasMatches(evidence, index)) tryMerge(merged, c);
    } else if (strategy === "co-occurrence") {
      for (const c of cooccurrenceMatches(evidence, index, bodies ?? {})) tryMerge(merged, c);
    } else if (strategy === "ner") {
      for (const c of nerMatches(evidence, index)) tryMerge(merged, c);
    }
  }

  return [...merged.values()].sort((a, b) => b.score - a.score);
}

function tryMerge(out: Map<string, LinkCandidate>, c: LinkCandidate): void {
  const existing = out.get(c.target);
  if (!existing || c.score > existing.score) out.set(c.target, c);
}

function aliasMatches(evidence: string, index: KnowledgeIndex): LinkCandidate[] {
  const lower = evidence.toLowerCase();
  const out: LinkCandidate[] = [];
  for (const [slug, entry] of index) {
    if (containsTerm(lower, slug)) {
      out.push({
        target: slug,
        score: ALIAS_SLUG_SCORE,
        action: decideLink(ALIAS_SLUG_SCORE),
        strategy: "alias",
        matchedTerm: slug,
      });
      continue;
    }
    for (const alias of entry.aliases) {
      if (containsTerm(lower, alias)) {
        out.push({
          target: slug,
          score: ALIAS_NAMED_SCORE,
          action: decideLink(ALIAS_NAMED_SCORE),
          strategy: "alias",
          matchedTerm: alias,
        });
        break;
      }
    }
  }
  return out;
}

function cooccurrenceMatches(
  evidence: string,
  index: KnowledgeIndex,
  bodies: Record<string, string>,
): LinkCandidate[] {
  const evTokens = tokenSet(evidence);
  if (evTokens.size === 0) return [];
  const out: LinkCandidate[] = [];
  for (const slug of index.keys()) {
    const body = bodies[slug];
    if (!body) continue;
    const bodyTokens = tokenSet(body);
    const overlap = intersect(evTokens, bodyTokens);
    if (overlap === 0) continue;
    const denom = Math.min(evTokens.size, bodyTokens.size);
    const ratio = overlap / denom; // 0..1
    const score = Math.round(ratio * COOCCURRENCE_MAX);
    out.push({
      target: slug,
      score,
      action: decideLink(score),
      strategy: "co-occurrence",
      matchedTerm: `overlap=${overlap}/${denom}`,
    });
  }
  return out;
}

function nerMatches(evidence: string, index: KnowledgeIndex): LinkCandidate[] {
  const entities = extractEntityTerms(evidence);
  if (entities.length === 0) return [];

  const out: LinkCandidate[] = [];
  for (const [slug, entry] of index) {
    const candidates = [slug, ...entry.aliases].map(normalizeEntityTerm);
    for (const entity of entities) {
      if (!candidates.includes(entity.normalized)) continue;
      out.push({
        target: slug,
        score: NER_SCORE,
        action: decideLink(NER_SCORE),
        strategy: "ner",
        matchedTerm: entity.raw,
      });
      break;
    }
  }
  return out;
}

function extractEntityTerms(text: string): Array<{ raw: string; normalized: string }> {
  const out: Array<{ raw: string; normalized: string }> = [];
  const seen = new Set<string>();
  const re = /\b(?:[A-Z][a-z0-9]+|[A-Z]{2,})(?:[\s-]+(?:[A-Z][a-z0-9]+|[A-Z]{2,}))*\b/g;
  for (const match of text.matchAll(re)) {
    const raw = match[0].trim();
    if (raw.length < 3) continue;
    const normalized = normalizeEntityTerm(raw);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push({ raw, normalized });
  }
  return out;
}

function normalizeEntityTerm(term: string): string {
  return term.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function containsTerm(haystack: string, term: string): boolean {
  const t = term.toLowerCase().trim();
  if (t.length === 0) return false;
  // Word-boundary aware match. Treat hyphen as part of the word.
  const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9-])${escaped}([^a-z0-9-]|$)`, "i").test(haystack);
}

function tokenSet(text: string): Set<string> {
  const out = new Set<string>();
  for (const tok of text.toLowerCase().split(/[^a-z0-9-]+/)) {
    if (tok.length < 3) continue;
    if (STOPWORDS.has(tok)) continue;
    out.add(tok);
  }
  return out;
}

function intersect(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n;
}
