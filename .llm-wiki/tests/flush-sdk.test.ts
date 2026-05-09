import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runFlush } from "../src/scripts/flush.js";

function makeTranscript(dir: string): string {
  const path = join(dir, "transcript.json");
  writeFileSync(
    path,
    JSON.stringify([
      { type: "user.message", content: "How do hooks work?" },
      { type: "assistant.message", content: "They run on lifecycle events." },
    ]),
    "utf8",
  );
  return path;
}

describe("runFlush (SDK-driven extractor)", () => {
  it("calls the headless Copilot prompt and appends the response to today's daily log", async () => {
    const wikiRoot = mkdtempSync(join(tmpdir(), "wiki-flush-"));
    mkdirSync(join(wikiRoot, "daily"), { recursive: true });
    const transcriptPath = makeTranscript(wikiRoot);

    const promptRunner = vi
      .fn()
      .mockResolvedValue("## Key Decisions\n- Use SDK hooks\n\n## Patterns\n- Headless flush");

    await runFlush({
      transcriptPath,
      wikiRoot,
      now: new Date("2026-04-29T10:00:00Z"),
      runPrompt: promptRunner,
    });

    expect(promptRunner).toHaveBeenCalledOnce();
    const sentPrompt = promptRunner.mock.calls[0]![0] as string;
    expect(sentPrompt).toContain("Extract key decisions");
    expect(sentPrompt).toContain("How do hooks work?");

    const daily = readFileSync(join(wikiRoot, "daily", "2026-04-29.md"), "utf8");
    expect(daily).toContain("## Key Decisions");
    expect(daily).toContain("- Use SDK hooks");
    expect(daily).toContain("sources:");
    expect(daily).toContain(transcriptPath);
  });

  it("respects the WIKI_INVOKED_BY recursion guard", async () => {
    const promptRunner = vi.fn();
    const prev = process.env.WIKI_INVOKED_BY;
    process.env.WIKI_INVOKED_BY = "memory_flush";
    try {
      await runFlush({
        transcriptPath: "/tmp/does-not-matter.json",
        wikiRoot: "/tmp/does-not-matter",
        now: new Date(),
        runPrompt: promptRunner,
      });
      expect(promptRunner).not.toHaveBeenCalled();
    } finally {
      if (prev === undefined) delete process.env.WIKI_INVOKED_BY;
      else process.env.WIKI_INVOKED_BY = prev;
    }
  });

  it("creates the daily directory if missing", async () => {
    const wikiRoot = mkdtempSync(join(tmpdir(), "wiki-flush-mk-"));
    const transcriptPath = makeTranscript(wikiRoot);

    await runFlush({
      transcriptPath,
      wikiRoot,
      now: new Date("2026-04-29T10:00:00Z"),
      runPrompt: async () => "## Key Decisions\n- ok",
    });

    expect(existsSync(join(wikiRoot, "daily", "2026-04-29.md"))).toBe(true);
  });
});
