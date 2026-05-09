import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildKnowledgeIndex, extractWikilinks } from "../src/lib/knowledge-index";

describe("buildKnowledgeIndex", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-ki-"));
    mkdirSync(join(root, "knowledge/concepts"), { recursive: true });
    mkdirSync(join(root, "knowledge/qa"), { recursive: true });
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("returns empty when knowledge dir absent", async () => {
    const empty = mkdtempSync(join(tmpdir(), "wiki-ki-empty-"));
    const idx = await buildKnowledgeIndex(empty);
    expect(idx.size).toBe(0);
    rmSync(empty, { recursive: true, force: true });
  });

  it("indexes md files by slug across nested folders", async () => {
    writeFileSync(join(root, "knowledge/concepts/foo.md"), "# Foo\n");
    writeFileSync(join(root, "knowledge/qa/bar-baz.md"), "# bar baz\n");
    const idx = await buildKnowledgeIndex(root);
    expect(idx.has("foo")).toBe(true);
    expect(idx.has("bar-baz")).toBe(true);
    expect(idx.get("foo")?.path).toMatch(/concepts\/foo\.md$/);
  });

  it("captures frontmatter aliases", async () => {
    writeFileSync(
      join(root, "knowledge/concepts/foo.md"),
      "---\ntitle: Foo\naliases: [Foobar, FOO]\n---\n# Foo\n",
    );
    const idx = await buildKnowledgeIndex(root);
    expect(idx.get("foo")?.aliases).toContain("foobar");
    expect(idx.get("foo")?.aliases).toContain("foo");
  });

  it("ignores hidden files and non-md", async () => {
    writeFileSync(join(root, "knowledge/concepts/.draft.md"), "x");
    writeFileSync(join(root, "knowledge/concepts/notes.txt"), "x");
    writeFileSync(join(root, "knowledge/concepts/ok.md"), "# ok\n");
    const idx = await buildKnowledgeIndex(root);
    expect([...idx.keys()].sort()).toEqual(["ok"]);
  });
});

describe("extractWikilinks", () => {
  it("returns [] when no links", () => {
    expect(extractWikilinks("plain text only")).toEqual([]);
  });

  it("captures simple [[target]]", () => {
    expect(extractWikilinks("see [[foo]] now")).toEqual([
      { target: "foo", alias: undefined, raw: "[[foo]]" },
    ]);
  });

  it("captures aliased [[target|label]]", () => {
    expect(extractWikilinks("see [[foo|the foo]] now")).toEqual([
      { target: "foo", alias: "the foo", raw: "[[foo|the foo]]" },
    ]);
  });

  it("captures multiple links across lines", () => {
    const r = extractWikilinks("a [[x]] and\n[[y|Y]] and [[z]]");
    expect(r.map((l) => l.target)).toEqual(["x", "y", "z"]);
  });

  it("trims whitespace inside links", () => {
    expect(extractWikilinks("[[  foo  ]]")[0].target).toBe("foo");
  });
});
