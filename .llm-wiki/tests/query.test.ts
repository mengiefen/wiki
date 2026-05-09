import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileBackAnswer, slugifyQuestion, runQuery } from "../src/scripts/query.js";

describe("query.slugifyQuestion", () => {
  it("normalises punctuation and casing", () => {
    expect(slugifyQuestion("How do I add a new Port?!")).toBe("how-do-i-add-a-new-port");
  });

  it("falls back to 'question' when input is empty after normalisation", () => {
    expect(slugifyQuestion("???")).toBe("question");
  });

  it("caps slug length at 60 chars", () => {
    const long = "a".repeat(200);
    expect(slugifyQuestion(long).length).toBe(60);
  });
});

describe("query.fileBackAnswer", () => {
  let wiki: string;

  beforeEach(() => {
    wiki = mkdtempSync(join(tmpdir(), "wiki-qa-"));
    mkdirSync(join(wiki, "knowledge"), { recursive: true });
  });

  afterEach(() => rmSync(wiki, { recursive: true, force: true }));

  it("writes a Q&A article into knowledge/qa/ with frontmatter", () => {
    const path = fileBackAnswer({
      question: "What is X?",
      answer: "X is a thing per [[x-article]].",
      wikiRoot: wiki,
      now: new Date("2026-04-30T00:00:00Z"),
    });
    expect(existsSync(path)).toBe(true);
    const content = readFileSync(path, "utf8");
    expect(content).toContain("title:");
    expect(content).toContain("tags: [qa]");
    expect(content).toContain("## Question");
    expect(content).toContain("What is X?");
    expect(content).toContain("[[x-article]]");
  });
});

describe("query.runQuery (with mocked prompt)", () => {
  let wiki: string;

  beforeEach(() => {
    wiki = mkdtempSync(join(tmpdir(), "wiki-q-"));
    mkdirSync(join(wiki, "knowledge"), { recursive: true });
  });

  afterEach(() => rmSync(wiki, { recursive: true, force: true }));

  it("returns the prompt result trimmed", async () => {
    writeFileSync(join(wiki, "knowledge", "index.md"), "- [[foo]]\n", "utf8");
    const out = await runQuery({
      question: "anything",
      wikiRoot: wiki,
      runPrompt: async () => "  some answer  ",
    });
    expect(out).toBe("some answer");
  });

  it("warns when index is missing", async () => {
    const out = await runQuery({
      question: "anything",
      wikiRoot: wiki,
      runPrompt: async () => "should not be called",
    });
    expect(out).toContain("Knowledge index not found");
  });
});
