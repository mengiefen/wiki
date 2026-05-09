import { describe, it, expect } from "vitest";
import {
  lintKnowledgeFile,
  lintKnowledgeDir,
  type KnowledgeLintError,
} from "../src/lint/knowledge-lint.js";
import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeContent(overrides: Record<string, string | number> = {}): string {
  const defaults: Record<string, string | number> = {
    title: "Some concept",
    type: "concept",
    lifecycle: "active",
    scope: "session",
    tier: "warm",
    rev: 0,
    "provenance:\n  extracted": 100,
    "provenance:\n  inferred": 0,
    "provenance:\n  ambiguous": 0,
  };
  // Build raw YAML manually for full control
  const extracted =
    overrides.extracted !== undefined ? overrides.extracted : 100;
  const inferred =
    overrides.inferred !== undefined ? overrides.inferred : 0;
  const ambiguous =
    overrides.ambiguous !== undefined ? overrides.ambiguous : 0;
  const type = overrides.type !== undefined ? overrides.type : "concept";
  const lifecycle =
    overrides.lifecycle !== undefined ? overrides.lifecycle : "active";

  return [
    "---",
    `title: ${overrides.title ?? "Some concept"}`,
    `type: ${type}`,
    `lifecycle: ${lifecycle}`,
    "scope: session",
    "tier: warm",
    "rev: 0",
    "sources:",
    "  - sess1",
    "pids:",
    "  - p1",
    "provenance:",
    `  extracted: ${extracted}`,
    `  inferred: ${inferred}`,
    `  ambiguous: ${ambiguous}`,
    "---",
    "",
    "Body text here.",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// lintKnowledgeFile — provenance drift
// ---------------------------------------------------------------------------

describe("lintKnowledgeFile > provenance drift", () => {
  it("passes when inferred+ambiguous = 0%", () => {
    const errors = lintKnowledgeFile("concept.md", makeContent());
    const provErrors = errors.filter((e) => e.rule === "provenance-drift");
    expect(provErrors).toHaveLength(0);
  });

  it("passes when inferred+ambiguous = exactly 40%", () => {
    // total=100, inferred=30, ambiguous=10 → drift=40%
    const errors = lintKnowledgeFile(
      "concept.md",
      makeContent({ extracted: 60, inferred: 30, ambiguous: 10 }),
    );
    const provErrors = errors.filter((e) => e.rule === "provenance-drift");
    expect(provErrors).toHaveLength(0);
  });

  it("fails when drift > 40%", () => {
    // total=100, inferred=30, ambiguous=12 → drift=42%
    const errors = lintKnowledgeFile(
      "concept.md",
      makeContent({ extracted: 58, inferred: 30, ambiguous: 12 }),
    );
    const provErrors = errors.filter((e) => e.rule === "provenance-drift");
    expect(provErrors).toHaveLength(1);
    expect(provErrors[0].message).toMatch(/42/);
  });

  it("fails when only ambiguous pushes drift over 40%", () => {
    const errors = lintKnowledgeFile(
      "c.md",
      makeContent({ extracted: 59, inferred: 0, ambiguous: 41 }),
    );
    expect(errors.filter((e) => e.rule === "provenance-drift")).toHaveLength(1);
  });

  it("passes when provenance block is missing (no drift to check)", () => {
    const content = "---\ntitle: x\ntype: concept\nlifecycle: active\n---\n\nbody";
    const errors = lintKnowledgeFile("c.md", content);
    expect(errors.filter((e) => e.rule === "provenance-drift")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// lintKnowledgeFile — taxonomy
// ---------------------------------------------------------------------------

describe("lintKnowledgeFile > taxonomy", () => {
  it("passes for all valid types", () => {
    for (const type of ["concept", "decision", "pattern", "pitfall"]) {
      const errors = lintKnowledgeFile("f.md", makeContent({ type }));
      expect(errors.filter((e) => e.rule === "invalid-type")).toHaveLength(0);
    }
  });

  it("fails for unknown type", () => {
    const errors = lintKnowledgeFile("f.md", makeContent({ type: "memo" }));
    const typeErrors = errors.filter((e) => e.rule === "invalid-type");
    expect(typeErrors).toHaveLength(1);
    expect(typeErrors[0].message).toMatch(/memo/);
  });

  it("fails when type field is missing", () => {
    const content = "---\ntitle: x\nlifecycle: active\n---\n\nbody";
    const errors = lintKnowledgeFile("f.md", content);
    expect(errors.filter((e) => e.rule === "invalid-type")).toHaveLength(1);
  });

  it("fails for wrong lifecycle value", () => {
    const errors = lintKnowledgeFile("f.md", makeContent({ lifecycle: "dead" }));
    const lcErrors = errors.filter((e) => e.rule === "invalid-lifecycle");
    expect(lcErrors).toHaveLength(1);
    expect(lcErrors[0].message).toMatch(/dead/);
  });

  it("passes for all valid lifecycle values", () => {
    for (const lc of ["draft", "active", "archived"]) {
      const errors = lintKnowledgeFile("f.md", makeContent({ lifecycle: lc }));
      expect(errors.filter((e) => e.rule === "invalid-lifecycle")).toHaveLength(0);
    }
  });
});

// ---------------------------------------------------------------------------
// lintKnowledgeDir
// ---------------------------------------------------------------------------

describe("lintKnowledgeDir", () => {
  let tmp: string;

  it("returns empty array for empty knowledge dir", async () => {
    tmp = await mkdtemp(join(tmpdir(), "lint-"));
    const dir = join(tmp, "knowledge");
    await mkdir(dir, { recursive: true });
    const results = await lintKnowledgeDir(tmp);
    expect(results).toHaveLength(0);
    await rm(tmp, { recursive: true, force: true });
  });

  it("aggregates errors across multiple files", async () => {
    tmp = await mkdtemp(join(tmpdir(), "lint-"));
    const dir = join(tmp, "knowledge", "concepts");
    await mkdir(dir, { recursive: true });

    await writeFile(
      join(dir, "good.md"),
      makeContent({ type: "concept" }),
      "utf8",
    );
    await writeFile(
      join(dir, "bad-type.md"),
      makeContent({ type: "unknown" }),
      "utf8",
    );
    await writeFile(
      join(dir, "bad-prov.md"),
      makeContent({ extracted: 50, inferred: 30, ambiguous: 25 }),
      "utf8",
    );

    const results = await lintKnowledgeDir(tmp);
    expect(results.some((e) => e.file.endsWith("bad-type.md"))).toBe(true);
    expect(results.some((e) => e.file.endsWith("bad-prov.md"))).toBe(true);
    expect(results.some((e) => e.file.endsWith("good.md"))).toBe(false);

    await rm(tmp, { recursive: true, force: true });
  });

  it("returns empty when knowledge dir does not exist", async () => {
    tmp = await mkdtemp(join(tmpdir(), "lint-"));
    const results = await lintKnowledgeDir(tmp);
    expect(results).toHaveLength(0);
    await rm(tmp, { recursive: true, force: true });
  });
});
