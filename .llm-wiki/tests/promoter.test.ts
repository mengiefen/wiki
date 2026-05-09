import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  promoteDryRunFile,
  promoteSession,
  type PromotedEntry,
} from "../src/compile/promoter.js";

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "promo-"));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

async function writeDryRunFixture(opts: {
  sessionId: string;
  pid: string;
  evidencePid?: string;
  mode: string;
  signal: string;
  evidence: string;
  autoLinks?: string[];
  date?: string;
}): Promise<string> {
  const date = opts.date ?? "2026-05-01";
  const dir = join(tmp, "_dryrun", date);
  await mkdir(dir, { recursive: true });

  const evidencePid = opts.evidencePid ?? opts.pid;
  const fm = [
    "---",
    "type: aha-candidate",
    "lifecycle: draft",
    `mode: ${opts.mode}`,
    `signal: ${opts.signal}`,
    `sessionId: ${opts.sessionId}`,
    `pid: ${opts.pid}`,
    `evidencePid: ${evidencePid}`,
    `capturedAt: 2026-05-01T00:00:00.000Z`,
    "---",
  ].join("\n");

  let linkBlock = "";
  if (opts.autoLinks && opts.autoLinks.length > 0) {
    const lines = opts.autoLinks.map(
      (t) =>
        `- [[${t}]] — score: 96 · action: auto · strategy: alias · matched: \`${t}\``,
    );
    linkBlock = `\n\n## Suggested links\n\n${lines.join("\n")}\n`;
  }

  const content = `${fm}\n\n# Aha candidate \`${opts.pid}\`\n\n> Mode: **${opts.mode}** · Signal: **${opts.signal}**\n\n${opts.evidence}\n${linkBlock}`;
  const filePath = join(dir, `aha-${opts.sessionId}-${opts.pid}.md`);
  await writeFile(filePath, content, "utf8");
  return filePath;
}

async function writeKnowledgeEntry(slug: string, subdir = "concepts"): Promise<void> {
  const dir = join(tmp, "knowledge", subdir);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, `${slug}.md`),
    `---\ntitle: ${slug}\n---\n\n# ${slug}\n`,
    "utf8",
  );
}

// ---------------------------------------------------------------------------
// Tests — promoteDryRunFile
// ---------------------------------------------------------------------------

describe("promoteDryRunFile", () => {
  it("returns null for debug mode", async () => {
    const fp = await writeDryRunFixture({
      sessionId: "s1",
      pid: "abc",
      mode: "debug",
      signal: "error_to_fix",
      evidence: "compiler failed but we fixed it",
    });
    const result = await promoteDryRunFile(tmp, fp);
    expect(result).toBeNull();
  });

  it("returns null for research mode", async () => {
    const fp = await writeDryRunFixture({
      sessionId: "s1",
      pid: "abc",
      mode: "research",
      signal: "decision_verb",
      evidence: "we decided to research more",
    });
    const result = await promoteDryRunFile(tmp, fp);
    expect(result).toBeNull();
  });

  it("promotes fix+error_to_fix to knowledge/concepts/", async () => {
    const fp = await writeDryRunFixture({
      sessionId: "s1",
      pid: "abc123",
      mode: "fix",
      signal: "error_to_fix",
      evidence: "compiler failed after upgrade; we fixed it by pinning the dep",
    });
    const result = await promoteDryRunFile(tmp, fp);
    expect(result).not.toBeNull();
    expect(result!.type).toBe("concept");
    expect(result!.slug).toBe("aha-abc123");
    expect(result!.knowledgePath).toContain("knowledge/concepts/aha-abc123.md");
  });

  it("promotes feature+decision_verb to knowledge/decisions/", async () => {
    const fp = await writeDryRunFixture({
      sessionId: "s1",
      pid: "def456",
      mode: "feature",
      signal: "decision_verb",
      evidence: "we decided to adopt vitest as the standard test runner",
    });
    const result = await promoteDryRunFile(tmp, fp);
    expect(result).not.toBeNull();
    expect(result!.type).toBe("decision");
    expect(result!.slug).toBe("aha-def456");
    expect(result!.knowledgePath).toContain("knowledge/decisions/aha-def456.md");
  });

  it("inserts [[wikilinks]] for auto-link targets in body", async () => {
    await writeKnowledgeEntry("dep-pinning");
    const fp = await writeDryRunFixture({
      sessionId: "s1",
      pid: "ghi",
      mode: "fix",
      signal: "error_to_fix",
      evidence: "we fixed the issue via dep-pinning in CI",
      autoLinks: ["dep-pinning"],
    });
    const result = await promoteDryRunFile(tmp, fp);
    expect(result).not.toBeNull();
    const body = await readFile(result!.knowledgePath, "utf8");
    expect(body).toContain("[[dep-pinning]]");
  });

  it("written file has correct frontmatter fields", async () => {
    const fp = await writeDryRunFixture({
      sessionId: "sess42",
      pid: "p1",
      evidencePid: "p0",
      mode: "fix",
      signal: "error_to_fix",
      evidence: "db migration failed; we rolled back to v3",
    });
    const result = await promoteDryRunFile(tmp, fp);
    const body = await readFile(result!.knowledgePath, "utf8");
    expect(body).toMatch(/^type: concept$/m);
    expect(body).toMatch(/^lifecycle: active$/m);
    expect(body).toMatch(/^rev: 0$/m);
    expect(body).toMatch(/^\s*- sess42$/m); // sources
    expect(body).toMatch(/^\s*- p1$/m); // pids
    expect(body).toMatch(/^\s*- p0$/m); // evidencePid
  });

  it("returns null when evidence references broken [[wikilink]]", async () => {
    const fp = await writeDryRunFixture({
      sessionId: "s1",
      pid: "broken",
      mode: "fix",
      signal: "error_to_fix",
      evidence: "we fixed it using [[does-not-exist]] approach",
      // no autoLinks — this is a raw [[ref]] in the evidence text itself
    });
    const result = await promoteDryRunFile(tmp, fp);
    expect(result).toBeNull();
  });

  it("is idempotent — second call overwrites without error", async () => {
    const fp = await writeDryRunFixture({
      sessionId: "s1",
      pid: "idem",
      mode: "feature",
      signal: "decision_verb",
      evidence: "we decided to use zod for schema validation",
    });
    const r1 = await promoteDryRunFile(tmp, fp);
    const r2 = await promoteDryRunFile(tmp, fp);
    expect(r1!.knowledgePath).toBe(r2!.knowledgePath);
  });
});

// ---------------------------------------------------------------------------
// Tests — promoteSession
// ---------------------------------------------------------------------------

describe("promoteSession", () => {
  it("promotes all eligible files for a session+date", async () => {
    await writeDryRunFixture({
      sessionId: "ss",
      pid: "c1",
      mode: "fix",
      signal: "error_to_fix",
      evidence: "fixed the build pipeline on CI",
      date: "2026-05-01",
    });
    await writeDryRunFixture({
      sessionId: "ss",
      pid: "c2",
      mode: "feature",
      signal: "decision_verb",
      evidence: "we decided to adopt trunk-based development",
      date: "2026-05-01",
    });
    const results = await promoteSession(tmp, "ss", "2026-05-01");
    expect(results).toHaveLength(2);
    expect(results.map((r) => r.slug).sort()).toEqual(["aha-c1", "aha-c2"]);
  });

  it("skips debug/research mode files in batch", async () => {
    await writeDryRunFixture({
      sessionId: "ss2",
      pid: "d1",
      mode: "debug",
      signal: "error_to_fix",
      evidence: "just debugging; not promotable",
      date: "2026-05-01",
    });
    const results = await promoteSession(tmp, "ss2", "2026-05-01");
    expect(results).toHaveLength(0);
  });

  it("returns empty array when no dry-run files exist for session+date", async () => {
    const results = await promoteSession(tmp, "no-such-session", "2026-05-01");
    expect(results).toHaveLength(0);
  });
});
