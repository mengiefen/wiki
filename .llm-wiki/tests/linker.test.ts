import { describe, it, expect } from "vitest";
import { decideLink, scoreCandidates } from "../src/compile/linker";
import type { KnowledgeIndex } from "../src/lib/knowledge-index";

function idx(entries: Array<{ slug: string; aliases?: string[]; body?: string }>): KnowledgeIndex {
  const m: KnowledgeIndex = new Map();
  for (const e of entries) {
    m.set(e.slug, {
      path: `/fake/${e.slug}.md`,
      relPath: `${e.slug}.md`,
      aliases: e.aliases ?? [],
      // body is read separately by linker; tests pass it via second arg
    } as never);
  }
  return m;
}

describe("decideLink", () => {
  it("maps thresholds to actions", () => {
    expect(decideLink(99)).toBe("auto");
    expect(decideLink(95)).toBe("auto");
    expect(decideLink(94)).toBe("auto-flag");
    expect(decideLink(85)).toBe("auto-flag");
    expect(decideLink(84)).toBe("review");
    expect(decideLink(70)).toBe("review");
    expect(decideLink(69)).toBe("skip");
    expect(decideLink(0)).toBe("skip");
  });
});

describe("scoreCandidates", () => {
  it("returns [] for empty knowledge", () => {
    expect(scoreCandidates("anything goes here", new Map(), { strategies: ["alias"] })).toEqual([]);
  });

  it("alias hit on slug scores ≥95 (auto)", () => {
    const i = idx([{ slug: "symlink-fix" }]);
    const r = scoreCandidates("we applied the symlink-fix today", i, { strategies: ["alias"] });
    const hit = r.find((c) => c.target === "symlink-fix");
    expect(hit).toBeDefined();
    expect(hit!.score).toBeGreaterThanOrEqual(95);
    expect(hit!.action).toBe("auto");
    expect(hit!.matchedTerm).toBe("symlink-fix");
  });

  it("alias hit on alias scores ≥85 (auto-flag)", () => {
    const i = idx([{ slug: "symlink-fix", aliases: ["dangling symlink"] }]);
    const r = scoreCandidates("found a dangling symlink in dist", i, { strategies: ["alias"] });
    const hit = r.find((c) => c.target === "symlink-fix");
    expect(hit).toBeDefined();
    expect(hit!.score).toBeGreaterThanOrEqual(85);
    expect(hit!.score).toBeLessThan(95);
    expect(hit!.action).toBe("auto-flag");
  });

  it("co-occurrence below alias threshold lands in review/skip", () => {
    const i = idx([{ slug: "symlink-fix", aliases: ["dangling symlink"] }]);
    const r = scoreCandidates(
      "we resolved a path issue with the build",
      i,
      { strategies: ["co-occurrence"] },
      { "symlink-fix": "we found a dangling symlink while resolving a build path issue" },
    );
    const hit = r.find((c) => c.target === "symlink-fix");
    expect(hit).toBeDefined();
    expect(hit!.score).toBeLessThan(85);
  });

  it("respects strategy ordering — alias-only ignores co-occurrence", () => {
    const i = idx([{ slug: "concept-x" }]);
    const r = scoreCandidates(
      "totally unrelated wording that shares nothing",
      i,
      { strategies: ["alias"] },
      { "concept-x": "totally unrelated wording that shares nothing important" },
    );
    expect(r.find((c) => c.target === "concept-x")).toBeUndefined();
  });

  it("dedupes by target, keeping the highest-scoring strategy", () => {
    const i = idx([{ slug: "symlink-fix", aliases: ["dangling symlink"] }]);
    const r = scoreCandidates(
      "the symlink-fix and dangling symlink both apply",
      i,
      { strategies: ["alias", "co-occurrence"] },
      { "symlink-fix": "the symlink-fix and dangling symlink both apply" },
    );
    const hits = r.filter((c) => c.target === "symlink-fix");
    expect(hits).toHaveLength(1);
    expect(hits[0].score).toBeGreaterThanOrEqual(95); // slug wins
  });

  it("NER strategy matches title-cased entity names to slugs", () => {
    const i = idx([{ slug: "azure-postgres" }]);
    const r = scoreCandidates("Azure Postgres failed over during the migration", i, {
      strategies: ["ner"],
    });
    const hit = r.find((c) => c.target === "azure-postgres");
    expect(hit).toBeDefined();
    expect(hit!.action).toBe("review");
    expect(hit!.matchedTerm).toBe("Azure Postgres");
  });

  it("NER strategy matches title-cased entities to aliases", () => {
    const i = idx([{ slug: "k8s-rollout", aliases: ["Kubernetes Rollout"] }]);
    const r = scoreCandidates("Kubernetes Rollout needed a staged deploy", i, {
      strategies: ["ner"],
    });
    expect(r.find((c) => c.target === "k8s-rollout")).toBeDefined();
  });
});
