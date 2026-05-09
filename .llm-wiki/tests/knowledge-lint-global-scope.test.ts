/**
 * tests/knowledge-lint-global-scope.test.ts
 *
 * Tests for the scope:global stricter provenance drift gate (P4).
 *
 * PRD requirement (R7, R8):
 *   Articles with `scope: global` must have drift ≤ 20%.
 *   All other articles (scope: local, missing, or any other value) keep the
 *   existing 40% threshold.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  lintKnowledgeFile,
  lintKnowledgeDir,
  LOCAL_DRIFT_THRESHOLD,
  GLOBAL_DRIFT_THRESHOLD,
} from "../src/lint/knowledge-lint.js";

// ---------------------------------------------------------------------------
// Content helpers
// ---------------------------------------------------------------------------

/**
 * Build a minimal valid knowledge article with configurable scope and
 * provenance numbers.  All percentages are raw integers (0-100).
 */
function makeArticle(opts: {
  scope?: string;
  extracted?: number;
  inferred?: number;
  ambiguous?: number;
}): string {
  const extracted = opts.extracted ?? 100;
  const inferred  = opts.inferred  ?? 0;
  const ambiguous = opts.ambiguous ?? 0;

  const lines = [
    "---",
    "title: Test Article",
    "type: concept",
    "lifecycle: active",
  ];
  if (opts.scope !== undefined) lines.push(`scope: ${opts.scope}`);
  lines.push(
    "tier: warm",
    "rev: 0",
    "sources:",
    "  - sess1",
    "provenance:",
    `  extracted: ${extracted}`,
    `  inferred: ${inferred}`,
    `  ambiguous: ${ambiguous}`,
    "---",
    "",
    "Body.",
  );
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Exported threshold constants
// ---------------------------------------------------------------------------

describe("exported threshold constants", () => {
  it("LOCAL_DRIFT_THRESHOLD is 0.4 (40%)", () => {
    expect(LOCAL_DRIFT_THRESHOLD).toBe(0.4);
  });

  it("GLOBAL_DRIFT_THRESHOLD is 0.2 (20%)", () => {
    expect(GLOBAL_DRIFT_THRESHOLD).toBe(0.2);
  });

  it("global threshold is stricter than local", () => {
    expect(GLOBAL_DRIFT_THRESHOLD).toBeLessThan(LOCAL_DRIFT_THRESHOLD);
  });
});

// ---------------------------------------------------------------------------
// lintKnowledgeFile > scope: global gate
// ---------------------------------------------------------------------------

describe("lintKnowledgeFile > scope: global — passes below or at 20%", () => {
  it("passes at 0% drift", () => {
    const errs = lintKnowledgeFile("f.md", makeArticle({ scope: "global" }));
    expect(errs.filter((e) => e.rule === "global-scope-drift")).toHaveLength(0);
  });

  it("passes at exactly 20% drift (boundary: inferred=20, total=100)", () => {
    const errs = lintKnowledgeFile(
      "f.md",
      makeArticle({ scope: "global", extracted: 80, inferred: 20, ambiguous: 0 }),
    );
    expect(errs.filter((e) => e.rule === "global-scope-drift")).toHaveLength(0);
  });

  it("passes when ambiguous+inferred = exactly 20 out of 100", () => {
    const errs = lintKnowledgeFile(
      "f.md",
      makeArticle({ scope: "global", extracted: 80, inferred: 10, ambiguous: 10 }),
    );
    expect(errs.filter((e) => e.rule === "global-scope-drift")).toHaveLength(0);
  });
});

describe("lintKnowledgeFile > scope: global — fails above 20%", () => {
  it("fails at 21% drift", () => {
    // extracted=79, inferred=21, total=100 → drift=21%
    const errs = lintKnowledgeFile(
      "f.md",
      makeArticle({ scope: "global", extracted: 79, inferred: 21, ambiguous: 0 }),
    );
    expect(errs.filter((e) => e.rule === "global-scope-drift")).toHaveLength(1);
  });

  it("fails at 30% drift (would pass the 40% local gate)", () => {
    const errs = lintKnowledgeFile(
      "f.md",
      makeArticle({ scope: "global", extracted: 70, inferred: 30, ambiguous: 0 }),
    );
    expect(errs.filter((e) => e.rule === "global-scope-drift")).toHaveLength(1);
  });

  it("fails at 40% drift (boundary that local articles pass)", () => {
    const errs = lintKnowledgeFile(
      "f.md",
      makeArticle({ scope: "global", extracted: 60, inferred: 30, ambiguous: 10 }),
    );
    expect(errs.filter((e) => e.rule === "global-scope-drift")).toHaveLength(1);
  });

  it("fails at 41% drift with global-scope-drift (not provenance-drift)", () => {
    const errs = lintKnowledgeFile(
      "f.md",
      makeArticle({ scope: "global", extracted: 59, inferred: 30, ambiguous: 11 }),
    );
    const driftErrs = errs.filter((e) => e.rule === "global-scope-drift");
    const oldErrs   = errs.filter((e) => e.rule === "provenance-drift");
    expect(driftErrs).toHaveLength(1);
    expect(oldErrs).toHaveLength(0);   // must NOT fire the old rule too
  });
});

describe("lintKnowledgeFile > scope: global — error message", () => {
  it("error message mentions the drift percentage", () => {
    const errs = lintKnowledgeFile(
      "f.md",
      makeArticle({ scope: "global", extracted: 70, inferred: 30, ambiguous: 0 }),
    );
    const msg = errs.find((e) => e.rule === "global-scope-drift")?.message ?? "";
    expect(msg).toContain("30");
  });

  it("error message mentions the 20% threshold", () => {
    const errs = lintKnowledgeFile(
      "f.md",
      makeArticle({ scope: "global", extracted: 70, inferred: 30, ambiguous: 0 }),
    );
    const msg = errs.find((e) => e.rule === "global-scope-drift")?.message ?? "";
    expect(msg).toContain("20");
  });

  it("error message mentions 'global'", () => {
    const errs = lintKnowledgeFile(
      "f.md",
      makeArticle({ scope: "global", extracted: 70, inferred: 30, ambiguous: 0 }),
    );
    const msg = errs.find((e) => e.rule === "global-scope-drift")?.message ?? "";
    expect(msg).toContain("global");
  });
});

describe("lintKnowledgeFile > scope: global — no provenance block", () => {
  it("passes when there is no provenance block (nothing to check)", () => {
    const content = [
      "---",
      "title: No Prov",
      "type: concept",
      "lifecycle: active",
      "scope: global",
      "---",
      "",
      "Body.",
    ].join("\n");
    const errs = lintKnowledgeFile("f.md", content);
    expect(errs.filter((e) => e.rule === "global-scope-drift")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// lintKnowledgeFile > non-global scope — still uses 40% threshold
// ---------------------------------------------------------------------------

describe("lintKnowledgeFile > scope: local — uses 40% threshold", () => {
  it("passes at 30% drift (below 40%)", () => {
    const errs = lintKnowledgeFile(
      "f.md",
      makeArticle({ scope: "local", extracted: 70, inferred: 30, ambiguous: 0 }),
    );
    expect(errs.filter((e) => e.rule === "provenance-drift")).toHaveLength(0);
    expect(errs.filter((e) => e.rule === "global-scope-drift")).toHaveLength(0);
  });

  it("fails at 41% drift with old provenance-drift rule (not global-scope-drift)", () => {
    const errs = lintKnowledgeFile(
      "f.md",
      makeArticle({ scope: "local", extracted: 59, inferred: 30, ambiguous: 11 }),
    );
    expect(errs.filter((e) => e.rule === "provenance-drift")).toHaveLength(1);
    expect(errs.filter((e) => e.rule === "global-scope-drift")).toHaveLength(0);
  });
});

describe("lintKnowledgeFile > no scope field — uses 40% threshold", () => {
  it("passes at 30% drift when scope is absent", () => {
    const errs = lintKnowledgeFile(
      "f.md",
      makeArticle({ extracted: 70, inferred: 30, ambiguous: 0 }),
    );
    expect(errs.filter((e) => e.rule === "provenance-drift")).toHaveLength(0);
    expect(errs.filter((e) => e.rule === "global-scope-drift")).toHaveLength(0);
  });

  it("fails at 41% drift with provenance-drift when scope is absent", () => {
    const errs = lintKnowledgeFile(
      "f.md",
      makeArticle({ extracted: 59, inferred: 30, ambiguous: 11 }),
    );
    expect(errs.filter((e) => e.rule === "provenance-drift")).toHaveLength(1);
    expect(errs.filter((e) => e.rule === "global-scope-drift")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// lintKnowledgeDir > scope:global files are caught
// ---------------------------------------------------------------------------

describe("lintKnowledgeDir > scope:global gate applied across directory", () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), "lint-global-"));
  });

  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it("catches a scope:global file with 30% drift that local articles would pass", async () => {
    const dir = join(tmp, "knowledge", "concepts");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "global-article.md"),
      makeArticle({ scope: "global", extracted: 70, inferred: 30, ambiguous: 0 }),
      "utf8",
    );

    const results = await lintKnowledgeDir(tmp);
    const globalErrs = results.filter((e) => e.rule === "global-scope-drift");
    expect(globalErrs).toHaveLength(1);
    expect(globalErrs[0].file).toContain("global-article.md");
  });

  it("does not flag a scope:local file with 30% drift", async () => {
    const dir = join(tmp, "knowledge", "concepts");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "local-article.md"),
      makeArticle({ scope: "local", extracted: 70, inferred: 30, ambiguous: 0 }),
      "utf8",
    );

    const results = await lintKnowledgeDir(tmp);
    expect(results.filter((e) => e.rule === "global-scope-drift")).toHaveLength(0);
    expect(results.filter((e) => e.rule === "provenance-drift")).toHaveLength(0);
  });

  it("distinguishes global vs local articles in the same directory", async () => {
    const dir = join(tmp, "knowledge", "concepts");
    await mkdir(dir, { recursive: true });

    // global: 30% drift → should fail (> 20%)
    await writeFile(
      join(dir, "global-high-drift.md"),
      makeArticle({ scope: "global", extracted: 70, inferred: 30 }),
      "utf8",
    );
    // local: 30% drift → should pass (≤ 40%)
    await writeFile(
      join(dir, "local-ok.md"),
      makeArticle({ scope: "local", extracted: 70, inferred: 30 }),
      "utf8",
    );
    // global: 10% drift → should pass
    await writeFile(
      join(dir, "global-clean.md"),
      makeArticle({ scope: "global", extracted: 90, inferred: 10 }),
      "utf8",
    );

    const results = await lintKnowledgeDir(tmp);
    const files = results.map((e) => e.file.split("/").pop());
    expect(files).toContain("global-high-drift.md");
    expect(files).not.toContain("local-ok.md");
    expect(files).not.toContain("global-clean.md");
  });
});
