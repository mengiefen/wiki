import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runQuery } from "../src/scripts/query.js";

describe("runQuery (SDK-driven query)", () => {
  it("includes the index and the question in the prompt and returns Copilot's answer", async () => {
    const root = mkdtempSync(join(tmpdir(), "wiki-query-"));
    mkdirSync(join(root, "knowledge"), { recursive: true });
    writeFileSync(
      join(root, "knowledge", "index.md"),
      "# Index\n\n- [[concepts/sdk-headless]]\n",
      "utf8",
    );

    const runPrompt = vi.fn().mockResolvedValue("SDK headless sessions enable zero-dep flush.");

    const answer = await runQuery({
      question: "what is the headless session pattern?",
      wikiRoot: root,
      runPrompt,
    });

    expect(runPrompt).toHaveBeenCalledOnce();
    const sent = runPrompt.mock.calls[0]![0] as string;
    expect(sent).toContain("# Index");
    expect(sent).toContain("what is the headless session pattern?");
    expect(answer).toBe("SDK headless sessions enable zero-dep flush.");
  });

  it("throws on empty question", async () => {
    await expect(runQuery({ question: "  ", wikiRoot: "/tmp", runPrompt: async () => "x" })).rejects.toThrow(
      /question is required/i,
    );
  });

  it("returns a placeholder when the index is missing", async () => {
    const root = mkdtempSync(join(tmpdir(), "wiki-query-empty-"));
    const answer = await runQuery({
      question: "anything",
      wikiRoot: root,
      runPrompt: async () => "no answer",
    });
    expect(answer).toMatch(/index/i);
  });
});
