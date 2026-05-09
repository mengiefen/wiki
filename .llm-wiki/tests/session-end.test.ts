import { describe, it, expect, vi } from "vitest";
import { handleSessionEnd } from "../src/hooks/session-end";

describe("handleSessionEnd", () => {
  it("spawns flush script with recursion guard env", () => {
    const spawner = vi.fn();

    handleSessionEnd({
      transcriptPath: ".llm-wiki/daily/.tmp-x.json",
      wikiRoot: ".llm-wiki",
      spawnImpl: spawner,
    });

    expect(spawner).toHaveBeenCalledOnce();
    expect(spawner).toHaveBeenCalledWith(
      "node",
      [".llm-wiki/dist/scripts/flush.js", "--transcript", ".llm-wiki/daily/.tmp-x.json"],
      { WIKI_INVOKED_BY: "memory_flush" }
    );
  });
});
