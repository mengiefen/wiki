import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runStructuralLint, runLlmContradictionLint } from "../src/scripts/lint.js";

describe("lint.runStructuralLint", () => {
  let wiki: string;

  beforeEach(() => {
    wiki = mkdtempSync(join(tmpdir(), "wiki-lint-"));
    mkdirSync(join(wiki, "knowledge", "concepts"), { recursive: true });
  });

  afterEach(() => rmSync(wiki, { recursive: true, force: true }));

  it("flags missing index, missing AGENTS.md, and orphan articles", () => {
    writeFileSync(
      join(wiki, "knowledge", "concepts", "foo.md"),
      "---\ntitle: Foo\nsources:\n  - daily/x.md\n---\n\nbody\n",
      "utf8",
    );
    const issues = runStructuralLint(wiki);
    const checks = issues.map((i) => i.check);
    expect(checks).toContain("index-exists");
    expect(checks).toContain("agents-exists");
  });

  it("flags missing frontmatter and missing required keys", () => {
    writeFileSync(join(wiki, "AGENTS.md"), "schema", "utf8");
    writeFileSync(join(wiki, "knowledge", "index.md"), "[[bad]]\n", "utf8");
    writeFileSync(join(wiki, "knowledge", "concepts", "no-fm.md"), "no frontmatter here", "utf8");
    writeFileSync(
      join(wiki, "knowledge", "concepts", "missing-key.md"),
      "---\ntitle: X\n---\n\nbody\n",
      "utf8",
    );
    const issues = runStructuralLint(wiki);
    const checks = issues.map((i) => i.check);
    expect(checks).toContain("frontmatter");
    expect(checks).toContain("frontmatter-keys");
  });

  it("flags non-shortest-path wikilinks and markdown-style links", () => {
    writeFileSync(join(wiki, "AGENTS.md"), "schema", "utf8");
    writeFileSync(join(wiki, "knowledge", "index.md"), "[[bad-links]]\n", "utf8");
    writeFileSync(
      join(wiki, "knowledge", "concepts", "bad-links.md"),
      [
        "---",
        "title: Bad",
        "sources:",
        "  - daily/x.md",
        "---",
        "",
        "See [[concepts/other.md]] and also [other](concepts/other.md).",
        "",
      ].join("\n"),
      "utf8",
    );
    const issues = runStructuralLint(wiki);
    const messages = issues.filter((i) => i.check === "wikilink-format").map((i) => i.message);
    expect(messages.length).toBeGreaterThanOrEqual(2);
  });

  it("flags articles not referenced from index as orphans", () => {
    writeFileSync(join(wiki, "AGENTS.md"), "schema", "utf8");
    writeFileSync(join(wiki, "knowledge", "index.md"), "no links here\n", "utf8");
    writeFileSync(
      join(wiki, "knowledge", "concepts", "orphan.md"),
      "---\ntitle: Orphan\nsources:\n  - daily/x.md\n---\n\nbody\n",
      "utf8",
    );
    const issues = runStructuralLint(wiki);
    expect(issues.some((i) => i.check === "orphans")).toBe(true);
  });

  it("returns no issues when wiki is clean", () => {
    writeFileSync(join(wiki, "AGENTS.md"), "schema", "utf8");
    writeFileSync(join(wiki, "knowledge", "index.md"), "[[clean]]\n", "utf8");
    writeFileSync(
      join(wiki, "knowledge", "concepts", "clean.md"),
      "---\ntitle: Clean\nsources:\n  - daily/x.md\n---\n\nbody [[other]] link\n",
      "utf8",
    );
    expect(runStructuralLint(wiki)).toEqual([]);
  });
});

describe("lint.runLlmContradictionLint", () => {
  let wiki: string;

  beforeEach(() => {
    wiki = mkdtempSync(join(tmpdir(), "wiki-lint-llm-"));
    mkdirSync(join(wiki, "knowledge", "concepts"), { recursive: true });
  });

  afterEach(() => rmSync(wiki, { recursive: true, force: true }));

  it("returns empty when LLM responds with []", async () => {
    writeFileSync(join(wiki, "knowledge", "concepts", "a.md"), "a", "utf8");
    writeFileSync(join(wiki, "knowledge", "concepts", "b.md"), "b", "utf8");
    const issues = await runLlmContradictionLint(wiki, async () => "[]");
    expect(issues).toEqual([]);
  });

  it("returns one issue per contradiction string from LLM", async () => {
    writeFileSync(join(wiki, "knowledge", "concepts", "a.md"), "a", "utf8");
    writeFileSync(join(wiki, "knowledge", "concepts", "b.md"), "b", "utf8");
    const issues = await runLlmContradictionLint(
      wiki,
      async () => '["a says X", "b says not X"]',
    );
    expect(issues).toHaveLength(2);
    expect(issues[0].check).toBe("contradiction");
  });

  it("strips ```json fences from LLM output", async () => {
    writeFileSync(join(wiki, "knowledge", "concepts", "a.md"), "a", "utf8");
    writeFileSync(join(wiki, "knowledge", "concepts", "b.md"), "b", "utf8");
    const issues = await runLlmContradictionLint(
      wiki,
      async () => '```json\n["conflict"]\n```',
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toBe("conflict");
  });
});
