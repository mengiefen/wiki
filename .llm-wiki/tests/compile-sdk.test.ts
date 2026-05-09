import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCompile } from "../src/scripts/compile.js";

function setupWiki(): string {
  const root = mkdtempSync(join(tmpdir(), "wiki-compile-"));
  mkdirSync(join(root, "daily"), { recursive: true });
  mkdirSync(join(root, "knowledge", "concepts"), { recursive: true });
  return root;
}

describe("runCompile (SDK-driven compiler)", () => {
  it("calls headless Copilot with the new daily logs and writes index/hot updates", async () => {
    const root = setupWiki();
    writeFileSync(
      join(root, "daily", "2026-04-29.md"),
      "## Key Decisions\n- Use SDK\n## Patterns\n- Headless flush\n",
      "utf8",
    );
    writeFileSync(join(root, "knowledge", "index.md"), "# Knowledge Index\n", "utf8");

    const runPrompt = vi.fn().mockResolvedValue(
      JSON.stringify({
        articles: [
          {
            path: "knowledge/concepts/sdk-headless.md",
            content: "# SDK Headless\n\nCopilot SDK enables headless sessions.\n",
          },
        ],
        index: "# Knowledge Index\n\n- [[concepts/sdk-headless]]\n",
        hot: "# Hot\n\n- [[concepts/sdk-headless]]\n",
      }),
    );

    await runCompile({ wikiRoot: root, runPrompt });

    expect(runPrompt).toHaveBeenCalledOnce();
    const sentPrompt = runPrompt.mock.calls[0]![0] as string;
    expect(sentPrompt).toContain("Use SDK");
    expect(sentPrompt).toContain("Knowledge Index");

    const article = readFileSync(join(root, "knowledge", "concepts", "sdk-headless.md"), "utf8");
    expect(article).toContain("# SDK Headless");
    expect(article).toContain("sources:");
    expect(article).toContain("daily/2026-04-29.md");

    expect(readFileSync(join(root, "knowledge", "index.md"), "utf8")).toContain("sdk-headless");
    expect(readFileSync(join(root, "knowledge", "hot.md"), "utf8")).toContain("sdk-headless");
    expect(existsSync(join(root, ".manifest.json"))).toBe(true);
  });

  it("does nothing when there are no changed daily logs", async () => {
    const root = setupWiki();
    const runPrompt = vi.fn();
    await runCompile({ wikiRoot: root, runPrompt });
    expect(runPrompt).not.toHaveBeenCalled();
  });

  it("respects the WIKI_INVOKED_BY recursion guard", async () => {
    const root = setupWiki();
    writeFileSync(join(root, "daily", "2026-04-29.md"), "x", "utf8");
    const runPrompt = vi.fn();

    const prev = process.env.WIKI_INVOKED_BY;
    process.env.WIKI_INVOKED_BY = "memory_compile";
    try {
      await runCompile({ wikiRoot: root, runPrompt });
      expect(runPrompt).not.toHaveBeenCalled();
    } finally {
      if (prev === undefined) delete process.env.WIKI_INVOKED_BY;
      else process.env.WIKI_INVOKED_BY = prev;
    }
  });

  it("logs an error and exits cleanly when LLM response is not valid JSON", async () => {
    const root = setupWiki();
    writeFileSync(join(root, "daily", "2026-04-29.md"), "x", "utf8");
    const runPrompt = vi.fn().mockResolvedValue("not json at all");

    await expect(runCompile({ wikiRoot: root, runPrompt })).rejects.toThrow(
      /compile output was not valid JSON/i,
    );
  });
});
