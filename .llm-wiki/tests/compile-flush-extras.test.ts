import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCompile } from "../src/scripts/compile.js";
import { runInboxFlush } from "../src/scripts/flush.js";

describe("compile.runCompile (--all + inbox)", () => {
  let wiki: string;

  beforeEach(() => {
    wiki = mkdtempSync(join(tmpdir(), "wiki-compile-"));
    mkdirSync(join(wiki, "daily"), { recursive: true });
    mkdirSync(join(wiki, "inbox"), { recursive: true });
    mkdirSync(join(wiki, "knowledge"), { recursive: true });
    mkdirSync(join(wiki, "scripts"), { recursive: true });
    delete process.env.WIKI_INVOKED_BY;
  });

  afterEach(() => rmSync(wiki, { recursive: true, force: true }));

  it("includes inbox sources in the compile prompt", async () => {
    writeFileSync(join(wiki, "daily", "2026-04-29.md"), "## decisions\n- decided X\n", "utf8");
    writeFileSync(join(wiki, "inbox", "external.md"), "external content here", "utf8");

    let captured = "";
    await runCompile({
      wikiRoot: wiki,
      runPrompt: async (p) => {
        captured = p;
        return JSON.stringify({
          articles: [
            {
              path: "knowledge/concepts/x.md",
              content: "---\ntitle: X\n---\n\nbody",
            },
          ],
          index: "[[x]]",
        });
      },
    });
    expect(captured).toContain("INBOX SOURCES");
    expect(captured).toContain("external content here");
    expect(existsSync(join(wiki, "knowledge", "concepts", "x.md"))).toBe(true);
  });

  it("with --all/all=true ignores state.json hashes", async () => {
    writeFileSync(join(wiki, "daily", "2026-04-29.md"), "log\n", "utf8");
    // Pre-fill state.json claiming the file is already processed
    writeFileSync(
      join(wiki, "scripts", "state.json"),
      JSON.stringify({ [join(wiki, "daily", "2026-04-29.md")]: "stalehash" }),
      "utf8",
    );

    let called = false;
    await runCompile({
      wikiRoot: wiki,
      all: true,
      runPrompt: async () => {
        called = true;
        return JSON.stringify({ articles: [], index: "i" });
      },
    });
    expect(called).toBe(true);
  });

  it("without --all skips when state.json is current", async () => {
    writeFileSync(join(wiki, "daily", "2026-04-29.md"), "log\n", "utf8");
    // First call hashes it
    await runCompile({
      wikiRoot: wiki,
      runPrompt: async () => JSON.stringify({ articles: [], index: "i" }),
    });
    // Second call: prompt should not be invoked
    let called = false;
    await runCompile({
      wikiRoot: wiki,
      runPrompt: async () => {
        called = true;
        return JSON.stringify({ articles: [], index: "i" });
      },
    });
    expect(called).toBe(false);
  });
});

describe("flush.runInboxFlush", () => {
  let wiki: string;

  beforeEach(() => {
    wiki = mkdtempSync(join(tmpdir(), "wiki-inbox-flush-"));
    mkdirSync(join(wiki, "inbox"), { recursive: true });
    delete process.env.WIKI_INVOKED_BY;
  });

  afterEach(() => rmSync(wiki, { recursive: true, force: true }));

  it("appends extracted content to today's daily log with sources frontmatter", async () => {
    writeFileSync(join(wiki, "inbox", "a.md"), "# A\nfact one\n", "utf8");
    writeFileSync(join(wiki, "inbox", "b.txt"), "fact two\n", "utf8");
    await runInboxFlush({
      wikiRoot: wiki,
      now: new Date("2026-04-30T12:00:00Z"),
      runPrompt: async () => "## Key Decisions\n- merged",
    });
    const dailyPath = join(wiki, "daily", "2026-04-30.md");
    expect(existsSync(dailyPath)).toBe(true);
    const content = readFileSync(dailyPath, "utf8");
    expect(content).toContain("- inbox/a.md");
    expect(content).toContain("- inbox/b.txt");
    expect(content).toContain("merged");
  });

  it("is a no-op when inbox is empty", async () => {
    let called = false;
    await runInboxFlush({
      wikiRoot: wiki,
      runPrompt: async () => {
        called = true;
        return "";
      },
    });
    expect(called).toBe(false);
    expect(existsSync(join(wiki, "daily"))).toBe(false);
  });

  it("respects WIKI_INVOKED_BY recursion guard", async () => {
    writeFileSync(join(wiki, "inbox", "a.md"), "fact", "utf8");
    process.env.WIKI_INVOKED_BY = "memory_flush";
    let called = false;
    try {
      await runInboxFlush({
        wikiRoot: wiki,
        runPrompt: async () => {
          called = true;
          return "";
        },
      });
    } finally {
      delete process.env.WIKI_INVOKED_BY;
    }
    expect(called).toBe(false);
  });
});
