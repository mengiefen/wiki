import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeDryRun, type DryRunCandidate } from "../src/capture/dryrun-writer";
import type { AhaCandidate } from "../src/capture/aha-detect";

const cand = (over: Partial<AhaCandidate> = {}): DryRunCandidate => ({
  candidate: {
    pid: "abc123",
    evidencePid: "ev999",
    mode: "fix",
    signal: "error_to_fix",
    evidence: "compile success after symlink fix on linux",
    ...over,
  },
  links: [],
});

describe("writeDryRun", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-dr-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("writes one markdown file per candidate under _dryrun/<date>/", async () => {
    const date = new Date("2026-05-01T12:00:00Z");
    const files = await writeDryRun(root, "sess-1", [cand()], { now: date });
    expect(files).toHaveLength(1);
    const dir = join(root, "_dryrun/2026-05-01");
    expect(existsSync(dir)).toBe(true);
  });

  it("writes structured frontmatter + evidence body", async () => {
    await writeDryRun(root, "sess-2", [cand()], { now: new Date("2026-05-01T00:00:00Z") });
    const dir = join(root, "_dryrun/2026-05-01");
    const { readdirSync } = await import("node:fs");
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const content = readFileSync(join(dir, files[0]), "utf8");
    expect(content).toMatch(/^---\n/);
    expect(content).toMatch(/type: aha-candidate/);
    expect(content).toMatch(/signal: error_to_fix/);
    expect(content).toMatch(/mode: fix/);
    expect(content).toMatch(/sessionId: sess-2/);
    expect(content).toMatch(/pid: abc123/);
    expect(content).toMatch(/evidencePid: ev999/);
    expect(content).toMatch(/lifecycle: draft/);
    expect(content).toMatch(/compile success after symlink fix/);
  });

  it("returns [] for empty candidate list and creates no file", async () => {
    const files = await writeDryRun(root, "sess", [], { now: new Date() });
    expect(files).toEqual([]);
    expect(existsSync(join(root, "_dryrun"))).toBe(false);
  });

  it("filenames are deterministic and namespaced by session+pid", async () => {
    await writeDryRun(root, "S", [cand({ pid: "x1" }), cand({ pid: "x2" })], {
      now: new Date("2026-05-01T00:00:00Z"),
    });
    const { readdirSync } = await import("node:fs");
    const files = readdirSync(join(root, "_dryrun/2026-05-01")).sort();
    expect(files).toEqual(["aha-S-x1.md", "aha-S-x2.md"]);
  });

  it("escapes evidence content that would break frontmatter", async () => {
    const evil = cand({ evidence: 'has "quotes" and a\nnewline and dashes --- end' });
    await writeDryRun(root, "S", [evil], { now: new Date("2026-05-01T00:00:00Z") });
    const { readdirSync } = await import("node:fs");
    const file = readdirSync(join(root, "_dryrun/2026-05-01"))[0];
    const content = readFileSync(join(root, "_dryrun/2026-05-01", file), "utf8");
    // Frontmatter must still parse: only one closing --- on its own line.
    const closes = content.match(/^---$/gm) ?? [];
    expect(closes.length).toBe(2);
  });
});
