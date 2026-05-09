import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runLearn, slugifyArea } from "../src/scripts/learn.js";

describe("slugifyArea", () => {
  it("lowercases and hyphenates", () => {
    expect(slugifyArea("Architecture")).toBe("architecture");
    expect(slugifyArea("Domain & Ports")).toBe("domain-ports");
  });

  it("trims surrounding non-alphanumerics", () => {
    expect(slugifyArea("  --hello--  ")).toBe("hello");
  });

  it("falls back to 'general' on empty input", () => {
    expect(slugifyArea("")).toBe("general");
    expect(slugifyArea("!!!")).toBe("general");
  });
});

describe("runLearn", () => {
  let dir: string;
  let wiki: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "wiki-learn-"));
    wiki = join(dir, ".llm-wiki");
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("creates a new LEARNED.md with frontmatter on first call", () => {
    const dest = runLearn({
      area: "Architecture",
      text: "Ports live in domain/ports; adapters import them.",
      wikiRoot: wiki,
      now: new Date("2026-04-30T12:00:00Z"),
    });

    expect(dest.endsWith("knowledge/learned/architecture.md")).toBe(true);
    expect(existsSync(dest)).toBe(true);
    const content = readFileSync(dest, "utf8");
    expect(content.startsWith("---\n")).toBe(true);
    expect(content).toContain('title: "Learned — architecture"');
    expect(content).toContain("area: architecture");
    expect(content).toContain("created: 2026-04-30");
    expect(content).toContain("updated: 2026-04-30");
    expect(content).toContain("## Entries");
    expect(content).toContain(
      "- 2026-04-30 — Ports live in domain/ports; adapters import them.",
    );
  });

  it("appends to existing file and refreshes updated:", () => {
    const first = runLearn({
      area: "architecture",
      text: "first learning",
      wikiRoot: wiki,
      now: new Date("2026-04-30T00:00:00Z"),
    });
    const second = runLearn({
      area: "architecture",
      text: "second learning",
      wikiRoot: wiki,
      now: new Date("2026-05-02T00:00:00Z"),
    });

    expect(second).toBe(first);
    const content = readFileSync(first, "utf8");
    expect(content).toContain("- 2026-04-30 — first learning");
    expect(content).toContain("- 2026-05-02 — second learning");
    expect(content).toContain("created: 2026-04-30");
    expect(content).toContain("updated: 2026-05-02");
    // append-only: the original line is still there in original order
    const idxFirst = content.indexOf("first learning");
    const idxSecond = content.indexOf("second learning");
    expect(idxFirst).toBeLessThan(idxSecond);
  });

  it("throws on empty text", () => {
    expect(() =>
      runLearn({ area: "x", text: "   ", wikiRoot: wiki }),
    ).toThrow(/empty/i);
  });

  it("uses 'general' when area slugifies to nothing", () => {
    const dest = runLearn({
      area: "@@@",
      text: "hello",
      wikiRoot: wiki,
      now: new Date("2026-04-30T00:00:00Z"),
    });
    expect(dest.endsWith("knowledge/learned/general.md")).toBe(true);
  });
});
