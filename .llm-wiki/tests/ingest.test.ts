import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runIngest } from "../src/scripts/ingest.js";

describe("ingest.runIngest", () => {
  let dir: string;
  let wiki: string;
  let src: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "wiki-ingest-"));
    wiki = join(dir, ".llm-wiki");
    src = join(dir, "source.md");
    writeFileSync(src, "# Source\n\nSome facts.\n", "utf8");
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("copies markdown into inbox/ with provenance frontmatter", () => {
    const dest = runIngest({ sourcePath: src, wikiRoot: wiki });
    expect(existsSync(dest)).toBe(true);
    const content = readFileSync(dest, "utf8");
    expect(content.startsWith("---\n")).toBe(true);
    expect(content).toContain("sources:");
    expect(content).toContain(`external:${src}`);
    expect(content).toContain("Some facts.");
  });

  it("throws when source file does not exist", () => {
    expect(() => runIngest({ sourcePath: join(dir, "missing.md"), wikiRoot: wiki })).toThrow();
  });
});
