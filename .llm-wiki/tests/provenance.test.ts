import { describe, expect, it } from "vitest";
import { addProvenance, parseProvenance } from "../src/lib/provenance.js";

describe("provenance", () => {
  it("adds a sources frontmatter to a body that has none", () => {
    const out = addProvenance("# Hello\n\nbody", ["daily/2026-04-29.md"]);
    expect(out).toContain("---");
    expect(out).toContain("sources:");
    expect(out).toContain("  - daily/2026-04-29.md");
    expect(out).toContain("# Hello");
  });

  it("preserves existing frontmatter and merges new sources", () => {
    const existing = [
      "---",
      "title: Foo",
      "sources:",
      "  - daily/2026-04-28.md",
      "---",
      "",
      "body",
    ].join("\n");
    const out = addProvenance(existing, ["daily/2026-04-29.md"]);
    const parsed = parseProvenance(out);
    expect(parsed.sources).toEqual(["daily/2026-04-28.md", "daily/2026-04-29.md"]);
    expect(out).toContain("title: Foo");
  });

  it("deduplicates source paths", () => {
    const out = addProvenance("body", ["a.md", "a.md", "b.md"]);
    const parsed = parseProvenance(out);
    expect(parsed.sources).toEqual(["a.md", "b.md"]);
  });

  it("parseProvenance returns empty sources for plain markdown", () => {
    expect(parseProvenance("just text")).toEqual({ sources: [] });
  });
});
