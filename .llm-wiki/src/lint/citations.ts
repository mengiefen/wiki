import { extractWikilinks, type KnowledgeIndex } from "../lib/knowledge-index.js";

export interface CitationError {
  target: string;
  raw: string;
  reason: string;
}

/**
 * Verify every `[[target]]` in `text` resolves to a slug present in the
 * knowledge index. Comparison is case-insensitive. Duplicate broken
 * targets are reported once per source.
 *
 * Returns `[]` when all links resolve. The compiler must refuse to write
 * a file whose body produces any citation error.
 */
export function validateCitations(text: string, index: KnowledgeIndex): CitationError[] {
  const seen = new Set<string>();
  const errors: CitationError[] = [];
  for (const link of extractWikilinks(text)) {
    const slug = link.target.toLowerCase();
    if (index.has(slug)) continue;
    if (seen.has(slug)) continue;
    seen.add(slug);
    errors.push({
      target: link.target,
      raw: link.raw,
      reason: `no knowledge entry for slug \`${slug}\``,
    });
  }
  return errors;
}
