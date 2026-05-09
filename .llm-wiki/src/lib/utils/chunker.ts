/**
 * chunker — Heading-aware markdown chunker.
 *
 * Ported and adapted from context-mode (mksglu/context-mode src/store.ts,
 * ContentStore#chunkMarkdown). Splits a markdown document into chunks along
 * heading boundaries, keeping code blocks intact.
 *
 * Used by the .llm-wiki ingest pipeline to break source documents into
 * indexable pieces before embedding or storing in the knowledge base.
 *
 * Key properties:
 * - Chunks are bounded by H1–H4 headings and horizontal rules.
 * - Code blocks are never split (collected as atomic units).
 * - Oversized chunks (> maxChunkBytes) are split at paragraph boundaries.
 * - Each chunk carries a hierarchical breadcrumb title (e.g. "Guide > Auth > JWT").
 *
 * All functions are pure (no I/O, no side effects).
 */

// ─────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────

/** A single chunk emitted by chunkMarkdown(). */
export interface MarkdownChunk {
  /** Breadcrumb title built from the heading hierarchy at this chunk's position. */
  title: string;
  /** The raw markdown content of this chunk (trimmed). */
  content: string;
  /** True if the chunk contains at least one fenced code block. */
  hasCode: boolean;
}

// ─────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────

/**
 * Hard byte limit per chunk. Oversized sections (e.g., a 50KB section between
 * two headings) hurt BM25 length normalization and produce unwieldy results.
 * Split at paragraph boundaries when a chunk exceeds this cap.
 */
export const DEFAULT_MAX_CHUNK_BYTES = 4096;

// ─────────────────────────────────────────────────────────
// Internal helpers
// ─────────────────────────────────────────────────────────

function buildTitle(
  stack: Array<{ level: number; text: string }>,
  current: string,
): string {
  const parts = stack.map((h) => h.text);
  if (parts.length === 0) return current;
  if (parts[parts.length - 1] === current) return parts.join(" > ");
  return [...parts, current].join(" > ");
}

// ─────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────

/**
 * Split a markdown string into bounded, searchable chunks.
 *
 * Chunk boundaries are:
 * - H1–H4 headings (`# ... ####`)
 * - Horizontal rules (`---`, `___`, `***`)
 *
 * Code blocks (``` fences) are treated as atomic: the whole block is
 * collected before the next boundary check. A chunk that would exceed
 * `maxChunkBytes` is split further at double-newline paragraph boundaries.
 *
 * @param text          - Raw markdown string to chunk.
 * @param maxChunkBytes - Byte cap per chunk (default 4096).
 * @returns Array of MarkdownChunk objects (may be empty for blank input).
 *
 * @example
 * ```typescript
 * const chunks = chunkMarkdown(articleText);
 * for (const chunk of chunks) {
 *   console.log(chunk.title, chunk.content.length, "bytes");
 * }
 * ```
 */
export function chunkMarkdown(
  text: string,
  maxChunkBytes: number = DEFAULT_MAX_CHUNK_BYTES,
): MarkdownChunk[] {
  const chunks: MarkdownChunk[] = [];
  const lines = text.split("\n");
  const headingStack: Array<{ level: number; text: string }> = [];
  let currentContent: string[] = [];
  let currentHeading = "";

  const flush = () => {
    const joined = currentContent.join("\n").trim();
    if (joined.length === 0) return;

    const title = buildTitle(headingStack, currentHeading);
    const hasCode = currentContent.some((l) => /^`{3,}/.test(l));

    if (Buffer.byteLength(joined) <= maxChunkBytes) {
      chunks.push({ title, content: joined, hasCode });
      currentContent = [];
      return;
    }

    // Split oversized chunk at paragraph boundaries (double newlines).
    const paragraphs = joined.split(/\n\n+/);
    let accumulator: string[] = [];
    let partIndex = 1;

    const flushAccumulator = () => {
      if (accumulator.length === 0) return;
      const part = accumulator.join("\n\n").trim();
      if (part.length === 0) return;
      const partTitle = paragraphs.length > 1 ? `${title} (${partIndex})` : title;
      partIndex++;
      chunks.push({
        title: partTitle,
        content: part,
        hasCode: part.includes("```"),
      });
      accumulator = [];
    };

    for (const para of paragraphs) {
      accumulator.push(para);
      const candidate = accumulator.join("\n\n");
      if (Buffer.byteLength(candidate) > maxChunkBytes && accumulator.length > 1) {
        accumulator.pop();
        flushAccumulator();
        accumulator = [para];
      }
    }
    flushAccumulator();

    currentContent = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Horizontal rule separator
    if (/^[-_*]{3,}\s*$/.test(line)) {
      flush();
      i++;
      continue;
    }

    // Heading (H1–H4)
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flush();

      const level = headingMatch[1].length;
      const heading = headingMatch[2].trim();

      while (
        headingStack.length > 0 &&
        headingStack[headingStack.length - 1].level >= level
      ) {
        headingStack.pop();
      }
      headingStack.push({ level, text: heading });
      currentHeading = heading;

      currentContent.push(line);
      i++;
      continue;
    }

    // Code block — collect entire block as a unit (never split mid-fence)
    const codeMatch = line.match(/^(`{3,})(.*)?$/);
    if (codeMatch) {
      const fence = codeMatch[1];
      const codeLines: string[] = [line];
      i++;

      while (i < lines.length) {
        codeLines.push(lines[i]);
        if (lines[i].startsWith(fence) && lines[i].trim() === fence) {
          i++;
          break;
        }
        i++;
      }

      currentContent.push(...codeLines);
      continue;
    }

    // Regular line
    currentContent.push(line);
    i++;
  }

  flush();

  return chunks;
}
