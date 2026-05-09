/**
 * Tests for the updated query.ts main() that uses queryWithFallback
 * when a root wiki path is available.
 *
 * runQuery itself is already covered by query.test.ts and query-sdk.test.ts.
 * This file focuses exclusively on:
 *   - runQueryMain() wiring local-only (no treasureRoot)
 *   - runQueryMain() wiring with treasureRoot → delegates to queryWithFallback
 *   - formatted labels in output
 */
import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runQueryMain } from "../src/scripts/query.js";
import type { WikiConfig } from "../src/lib/config.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeWiki(indexContent = "# Index\n"): string {
  const dir = mkdtempSync(join(tmpdir(), "wiki-qm-"));
  mkdirSync(join(dir, "knowledge"), { recursive: true });
  writeFileSync(join(dir, "knowledge", "index.md"), indexContent, "utf8");
  return dir;
}

function cleanup(...dirs: string[]): void {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// runQueryMain — no treasureRoot (legacy local-only mode)
// ---------------------------------------------------------------------------

describe("runQueryMain > local-only (no treasureRoot)", () => {
  it("returns the raw LLM answer when index exists", async () => {
    const wiki = makeWiki();
    try {
      const result = await runQueryMain({
        question: "what is ports-first?",
        localWikiRoot: wiki,
        runPrompt: async () => "Ports-first separates domain from I/O.",
      });
      expect(result.answer).toBe("Ports-first separates domain from I/O.");
    } finally {
      cleanup(wiki);
    }
  });

  it("tier is 'local' when no treasureRoot is supplied", async () => {
    const wiki = makeWiki();
    try {
      const result = await runQueryMain({
        question: "anything",
        localWikiRoot: wiki,
        runPrompt: async () => "Some answer.",
      });
      expect(result.tier).toBe("local");
    } finally {
      cleanup(wiki);
    }
  });
});

// ---------------------------------------------------------------------------
// runQueryMain — with treasureRoot (fallback mode)
// ---------------------------------------------------------------------------

describe("runQueryMain > with treasureRoot", () => {
  it("returns '[local]' tier when local hit", async () => {
    const wiki = makeWiki();
    const root = makeWiki();
    try {
      const result = await runQueryMain({
        question: "ports-first",
        localWikiRoot: wiki,
        treasureRoot: root,
        runPrompt: async () => "Local answer HIT",
        isHit: (a) => a.endsWith("HIT"),
      });
      expect(result.tier).toBe("local");
      expect(result.formatted).toMatch(/^\[local\]/);
    } finally {
      cleanup(wiki, root);
    }
  });

  it("returns '[root]' tier when local misses and root hits", async () => {
    const wiki = makeWiki();
    const root = makeWiki();
    try {
      const runPrompt = vi.fn()
        .mockResolvedValueOnce("Local MISS")
        .mockResolvedValueOnce("Root answer HIT");
      const result = await runQueryMain({
        question: "frozen dataclass",
        localWikiRoot: wiki,
        treasureRoot: root,
        runPrompt,
        isHit: (a) => a.endsWith("HIT"),
      });
      expect(result.tier).toBe("root");
      expect(result.formatted).toMatch(/^\[root\]/);
    } finally {
      cleanup(wiki, root);
    }
  });

  it("returns 'none' tier when both miss", async () => {
    const wiki = makeWiki();
    const root = makeWiki();
    try {
      const result = await runQueryMain({
        question: "xyzzy nonsense",
        localWikiRoot: wiki,
        treasureRoot: root,
        runPrompt: async () => "MISS",
        isHit: () => false,
      });
      expect(result.tier).toBe("none");
    } finally {
      cleanup(wiki, root);
    }
  });
});

// ---------------------------------------------------------------------------
// runQueryMain > config-driven rootFallback
// ---------------------------------------------------------------------------

/** Build a minimal WikiConfig with query.rootFallback overridden. */
function makeConfig(rootFallback: boolean): WikiConfig {
  return {
    flush:       { onSessionEnd: true, watermarkToolCount: null },
    linker:      { strategies: ["alias", "co-occurrence"] },
    confirm:     { modelStrategy: "fixed", model: "gpt-4.1" },
    diagnostics: { sink: "stderr" },
    root:        { path: null, fallback: true },
    query:       { rootFallback, rootFilter: [] },
  };
}

describe("runQueryMain > config-driven rootFallback", () => {
  it("rootFallback:false in config → root never queried even on local miss", async () => {
    const wiki = makeWiki();
    const root = makeWiki();
    try {
      const runPrompt = vi.fn().mockResolvedValue("MISS");
      const result = await runQueryMain({
        question: "anything",
        localWikiRoot: wiki,
        treasureRoot: root,
        runPrompt,
        isHit: () => false,
        loadConfigFn: () => makeConfig(false),
      });
      // fallback disabled → one call only (local), tier stays local
      expect(runPrompt).toHaveBeenCalledTimes(1);
      expect(result.tier).toBe("local");
    } finally {
      cleanup(wiki, root);
    }
  });

  it("rootFallback:true in config → root queried after local miss", async () => {
    const wiki = makeWiki();
    const root = makeWiki();
    try {
      const runPrompt = vi.fn()
        .mockResolvedValueOnce("MISS")
        .mockResolvedValueOnce("Root answer HIT");
      const result = await runQueryMain({
        question: "frozen dataclass",
        localWikiRoot: wiki,
        treasureRoot: root,
        runPrompt,
        isHit: (a) => a.endsWith("HIT"),
        loadConfigFn: () => makeConfig(true),
      });
      expect(runPrompt).toHaveBeenCalledTimes(2);
      expect(result.tier).toBe("root");
    } finally {
      cleanup(wiki, root);
    }
  });

  it("no config file → rootFallback defaults to true (root queried on miss)", async () => {
    const wiki = makeWiki();   // no wiki.config.json written
    const root = makeWiki();
    try {
      const runPrompt = vi.fn()
        .mockResolvedValueOnce("MISS")
        .mockResolvedValueOnce("Root answer HIT");
      const result = await runQueryMain({
        question: "anything",
        localWikiRoot: wiki,
        treasureRoot: root,
        runPrompt,
        isHit: (a) => a.endsWith("HIT"),
        // no loadConfigFn → real loadConfig used; no file → defaults apply
      });
      expect(runPrompt).toHaveBeenCalledTimes(2);
      expect(result.tier).toBe("root");
    } finally {
      cleanup(wiki, root);
    }
  });

  it("config loaded from localWikiRoot, not treasureRoot", async () => {
    const wiki = makeWiki();
    const root = makeWiki();
    // Write rootFallback:false only to the local wiki config
    writeFileSync(
      join(wiki, "wiki.config.json"),
      JSON.stringify({ query: { rootFallback: false } }),
      "utf8",
    );
    try {
      const runPrompt = vi.fn().mockResolvedValue("MISS");
      await runQueryMain({
        question: "anything",
        localWikiRoot: wiki,
        treasureRoot: root,
        runPrompt,
        isHit: () => false,
        // real loadConfig — reads from wiki dir
      });
      // rootFallback:false means only one call (no root query)
      expect(runPrompt).toHaveBeenCalledTimes(1);
    } finally {
      cleanup(wiki, root);
    }
  });
});
