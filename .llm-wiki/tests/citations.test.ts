import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateCitations } from "../src/lint/citations";
import { buildKnowledgeIndex } from "../src/lib/knowledge-index";

describe("validateCitations", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-cite-"));
    mkdirSync(join(root, "knowledge/concepts"), { recursive: true });
    writeFileSync(join(root, "knowledge/concepts/foo.md"), "# Foo\n");
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("returns no errors when text has no wikilinks", async () => {
    const idx = await buildKnowledgeIndex(root);
    expect(validateCitations("plain text", idx)).toEqual([]);
  });

  it("returns no errors when every link resolves", async () => {
    const idx = await buildKnowledgeIndex(root);
    expect(validateCitations("see [[foo]]", idx)).toEqual([]);
  });

  it("flags broken targets with the raw link", async () => {
    const idx = await buildKnowledgeIndex(root);
    const errs = validateCitations("see [[bar]] and [[foo]]", idx);
    expect(errs).toHaveLength(1);
    expect(errs[0].target).toBe("bar");
    expect(errs[0].raw).toBe("[[bar]]");
    expect(errs[0].reason).toMatch(/no knowledge entry/i);
  });

  it("is case-insensitive on slug match", async () => {
    const idx = await buildKnowledgeIndex(root);
    expect(validateCitations("see [[FOO]]", idx)).toEqual([]);
  });

  it("dedupes broken targets per source", async () => {
    const idx = await buildKnowledgeIndex(root);
    const errs = validateCitations("[[bar]] [[bar]] [[bar]]", idx);
    expect(errs).toHaveLength(1);
  });
});
