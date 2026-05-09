import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, writeFile } from "node:fs/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildSpateReport, type SpateReport } from "../src/reports/spate.js";

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "spate-"));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function writeKnowledge(
  slug: string,
  subdir: string,
  opts: {
    type?: string;
    lifecycle?: string;
    tier?: string;
    capturedAt?: string;
    inferred?: number;
    ambiguous?: number;
    extracted?: number;
  } = {},
): Promise<void> {
  const dir = join(tmp, "knowledge", subdir);
  await mkdir(dir, { recursive: true });
  const extracted = opts.extracted ?? 100;
  const inferred = opts.inferred ?? 0;
  const ambiguous = opts.ambiguous ?? 0;
  await writeFile(
    join(dir, `${slug}.md`),
    [
      "---",
      `title: ${slug}`,
      `type: ${opts.type ?? "concept"}`,
      `lifecycle: ${opts.lifecycle ?? "active"}`,
      `tier: ${opts.tier ?? "warm"}`,
      "rev: 0",
      "sources:",
      "  - sess1",
      "pids:",
      "  - p1",
      opts.capturedAt ? `capturedAt: ${opts.capturedAt}` : "",
      "provenance:",
      `  extracted: ${extracted}`,
      `  inferred: ${inferred}`,
      `  ambiguous: ${ambiguous}`,
      "---",
      "",
      `Body of ${slug}.`,
    ]
      .filter((l) => l !== "")
      .join("\n"),
    "utf8",
  );
}

async function writeDryRunFile(
  sessionId: string,
  pid: string,
  mode: string,
  date: string,
): Promise<void> {
  const dir = join(tmp, "_dryrun", date);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, `aha-${sessionId}-${pid}.md`),
    [
      "---",
      "type: aha-candidate",
      "lifecycle: draft",
      `mode: ${mode}`,
      "signal: error_to_fix",
      `sessionId: ${sessionId}`,
      `pid: ${pid}`,
      `evidencePid: ${pid}`,
      `capturedAt: ${date}T00:00:00.000Z`,
      "---",
      "",
      "Evidence text for testing purposes only.",
    ].join("\n"),
    "utf8",
  );
}

// ---------------------------------------------------------------------------
// buildSpateReport
// ---------------------------------------------------------------------------

describe("buildSpateReport", () => {
  it("returns zero counts when knowledge/ and _dryrun/ are empty", async () => {
    const report = await buildSpateReport(tmp, new Date("2026-05-01"));
    expect(report.date).toBe("2026-05-01");
    expect(report.totalKnowledgeEntries).toBe(0);
    expect(report.promotedToday).toHaveLength(0);
    expect(report.lintViolations).toHaveLength(0);
    expect(report.dryRunToday).toBe(0);
  });

  it("counts all knowledge entries regardless of subdir", async () => {
    await writeKnowledge("concept-a", "concepts");
    await writeKnowledge("concept-b", "concepts");
    await writeKnowledge("decision-a", "decisions");
    const report = await buildSpateReport(tmp, new Date("2026-05-01"));
    expect(report.totalKnowledgeEntries).toBe(3);
  });

  it("detects promoted-today entries from _dryrun/<date>/", async () => {
    await writeDryRunFile("sess1", "p1", "fix", "2026-05-01");
    await writeDryRunFile("sess1", "p2", "fix", "2026-05-01");
    await writeDryRunFile("sess1", "p3", "fix", "2026-04-30"); // yesterday — not today
    const report = await buildSpateReport(tmp, new Date("2026-05-01"));
    expect(report.dryRunToday).toBe(2);
  });

  it("reports lint violations from knowledge/", async () => {
    await writeKnowledge("bad-type", "concepts", { type: "memo" });
    await writeKnowledge("bad-prov", "concepts", {
      extracted: 50,
      inferred: 30,
      ambiguous: 25,
    });
    await writeKnowledge("good", "concepts");
    const report = await buildSpateReport(tmp, new Date("2026-05-01"));
    expect(report.lintViolations.length).toBeGreaterThanOrEqual(2);
    expect(report.lintViolations.some((e) => e.rule === "invalid-type")).toBe(true);
    expect(report.lintViolations.some((e) => e.rule === "provenance-drift")).toBe(true);
  });

  it("breakdowns type counts correctly", async () => {
    await writeKnowledge("c1", "concepts", { type: "concept" });
    await writeKnowledge("c2", "concepts", { type: "concept" });
    await writeKnowledge("d1", "decisions", { type: "decision" });
    await writeKnowledge("p1", "patterns", { type: "pattern" });
    const report = await buildSpateReport(tmp, new Date("2026-05-01"));
    expect(report.byType["concept"]).toBe(2);
    expect(report.byType["decision"]).toBe(1);
    expect(report.byType["pattern"]).toBe(1);
    expect(report.byType["pitfall"] ?? 0).toBe(0);
  });

  it("counts archived entries separately from active", async () => {
    await writeKnowledge("active1", "concepts", { lifecycle: "active" });
    await writeKnowledge("active2", "concepts", { lifecycle: "active" });
    await writeKnowledge("archived1", "concepts", { lifecycle: "archived" });
    const report = await buildSpateReport(tmp, new Date("2026-05-01"));
    expect(report.byLifecycle["active"]).toBe(2);
    expect(report.byLifecycle["archived"]).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// renderSpateReport (markdown output)
// ---------------------------------------------------------------------------

describe("renderSpateReport", () => {
  it("renders a markdown report with all sections", async () => {
    const { renderSpateReport } = await import("../src/reports/spate.js");
    const report: SpateReport = {
      date: "2026-05-01",
      totalKnowledgeEntries: 3,
      byType: { concept: 2, decision: 1, pattern: 0, pitfall: 0 },
      byLifecycle: { draft: 0, active: 3, archived: 0 },
      promotedToday: ["aha-p1", "aha-p2"],
      dryRunToday: 2,
      lintViolations: [],
    };
    const md = renderSpateReport(report);
    expect(md).toMatch(/^# SPATE report/m);
    expect(md).toMatch(/2026-05-01/);
    expect(md).toMatch(/Knowledge entries.*3/i);
    expect(md).toMatch(/Promoted today.*2/i);
    expect(md).toMatch(/Lint violations.*0/i);
    expect(md).toMatch(/concept.*2/i);
    expect(md).toMatch(/decision.*1/i);
  });

  it("includes lint violation details when present", async () => {
    const { renderSpateReport } = await import("../src/reports/spate.js");
    const report: SpateReport = {
      date: "2026-05-01",
      totalKnowledgeEntries: 1,
      byType: { concept: 0, decision: 0, pattern: 0, pitfall: 0 },
      byLifecycle: { draft: 0, active: 0, archived: 0 },
      promotedToday: [],
      dryRunToday: 0,
      lintViolations: [
        {
          file: "knowledge/concepts/bad.md",
          rule: "invalid-type",
          message: 'invalid type "memo"',
        },
      ],
    };
    const md = renderSpateReport(report);
    expect(md).toMatch(/invalid-type/);
    expect(md).toMatch(/bad\.md/);
  });
});
