import { describe, it, expect } from "vitest";
import { chunkMarkdown, DEFAULT_MAX_CHUNK_BYTES } from "../../src/lib/utils/chunker.js";

describe("chunkMarkdown", () => {
  it("returns empty array for blank input", () => {
    expect(chunkMarkdown("")).toEqual([]);
    expect(chunkMarkdown("   \n\n  ")).toEqual([]);
  });

  it("emits a single chunk for content with no headings", () => {
    const chunks = chunkMarkdown("Hello world.\nSecond line.");
    expect(chunks).toHaveLength(1);
    expect(chunks[0].content).toContain("Hello world");
    expect(chunks[0].hasCode).toBe(false);
  });

  it("splits on H1 headings", () => {
    const md = `# Section A\nContent A\n# Section B\nContent B`;
    const chunks = chunkMarkdown(md);
    expect(chunks).toHaveLength(2);
    expect(chunks[0].title).toContain("Section A");
    expect(chunks[1].title).toContain("Section B");
  });

  it("builds hierarchical breadcrumb titles", () => {
    const md = `# Guide\n## Auth\n### JWT\nContent`;
    const chunks = chunkMarkdown(md);
    const last = chunks[chunks.length - 1];
    expect(last.title).toBe("Guide > Auth > JWT");
  });

  it("pops deeper heading levels when a shallower heading appears", () => {
    const md = `# A\n## A1\n# B\nContent B`;
    const chunks = chunkMarkdown(md);
    const bChunk = chunks.find((c) => c.content.includes("Content B"));
    expect(bChunk?.title).toBe("B");
  });

  it("splits on horizontal rules", () => {
    const md = `Intro\n---\nAfter rule`;
    const chunks = chunkMarkdown(md);
    expect(chunks).toHaveLength(2);
  });

  it("does not split inside a fenced code block", () => {
    const md = `# Section\n\`\`\`js\nconst x = 1;\n# fake heading inside code\n\`\`\`\nAfter`;
    const chunks = chunkMarkdown(md);
    // The # inside the code block should NOT create a new chunk
    const sectionChunk = chunks.find((c) => c.title.includes("Section"));
    expect(sectionChunk?.content).toContain("# fake heading inside code");
  });

  it("sets hasCode=true when chunk contains a fenced code block", () => {
    const md = `# Code section\n\`\`\`ts\nconst x = 1;\n\`\`\``;
    const chunks = chunkMarkdown(md);
    expect(chunks[0].hasCode).toBe(true);
  });

  it("sets hasCode=false when no code blocks present", () => {
    const md = `# Plain\nJust text.`;
    const chunks = chunkMarkdown(md);
    expect(chunks[0].hasCode).toBe(false);
  });

  it("splits oversized chunks at paragraph boundaries", () => {
    // Create a section larger than DEFAULT_MAX_CHUNK_BYTES
    const bigPara = "word ".repeat(300); // ~1500 chars, 1500 bytes each
    const md = `# Big\n${bigPara}\n\n${bigPara}\n\n${bigPara}\n\n${bigPara}`;
    const chunks = chunkMarkdown(md, 2000);
    // Should produce at least 2 chunks from this oversized section
    expect(chunks.length).toBeGreaterThan(1);
    // Each chunk should be within budget (with some tolerance for exact boundary)
    for (const chunk of chunks) {
      // Split chunks get numbered titles
      if (chunks.length > 1) {
        expect(Buffer.byteLength(chunk.content)).toBeLessThanOrEqual(3000);
      }
    }
  });

  it("numbers multi-part chunks when splitting oversized content", () => {
    const bigPara = "word ".repeat(500);
    const md = `# Oversized\n${bigPara}\n\n${bigPara}\n\n${bigPara}`;
    const chunks = chunkMarkdown(md, 1000);
    const numbered = chunks.filter((c) => c.title.includes("(1)") || c.title.includes("(2)"));
    expect(numbered.length).toBeGreaterThan(0);
  });

  it("respects custom maxChunkBytes parameter by splitting at paragraph boundaries", () => {
    // Use double-newline separated paragraphs so the chunker has split points
    const para = "word ".repeat(50).trim(); // ~250 bytes each
    const md = `# Section\n${para}\n\n${para}\n\n${para}\n\n${para}`;
    const chunks = chunkMarkdown(md, 300);
    // With 300 byte budget and ~250-byte paragraphs, each chunk should be at most 1-2 paragraphs
    expect(chunks.length).toBeGreaterThan(1);
  });

  it("DEFAULT_MAX_CHUNK_BYTES is 4096", () => {
    expect(DEFAULT_MAX_CHUNK_BYTES).toBe(4096);
  });

  it("handles H2 and H3 correctly", () => {
    const md = `## Auth\n### JWT\nJWT content\n### OAuth\nOAuth content`;
    const chunks = chunkMarkdown(md);
    const jwtChunk = chunks.find((c) => c.content.includes("JWT content"));
    const oauthChunk = chunks.find((c) => c.content.includes("OAuth content"));
    expect(jwtChunk?.title).toBe("Auth > JWT");
    expect(oauthChunk?.title).toBe("Auth > OAuth");
  });
});
