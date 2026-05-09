import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendBuffer } from "../src/capture/buffer";
import { runAhaPipeline } from "../src/capture/pipeline";

describe("pipeline P2 — linker + citations", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-p2-"));
    mkdirSync(join(root, "knowledge/concepts"), { recursive: true });
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("emits link suggestions in dry-run when knowledge slug appears in evidence", async () => {
    writeFileSync(join(root, "knowledge/concepts/symlink-fix.md"), "# Symlink fix\n");
    await appendBuffer(root, "S", {
      kind: "tool",
      pid: "t1",
      timestamp: 1,
      toolName: "bash",
      success: false,
      digest: "ENOENT failure here please retry",
    });
    await appendBuffer(root, "S", {
      kind: "tool",
      pid: "t2",
      timestamp: 2,
      toolName: "bash",
      success: true,
      digest: "compile success after symlink-fix landed in main",
    });
    const r = await runAhaPipeline(root, "S", { now: new Date("2026-05-01T00:00:00Z") });
    expect(r.candidates.length).toBeGreaterThan(0);
    const file = readdirSync(join(root, "_dryrun/2026-05-01"))[0];
    const body = readFileSync(join(root, "_dryrun/2026-05-01", file), "utf8");
    expect(body).toMatch(/Suggested links/);
    expect(body).toMatch(/\[\[symlink-fix\]\]/);
    expect(body).toMatch(/score: 96/);
    expect(body).toMatch(/action: auto/);
  });

  it("citation validator passes for the generated dry-run body", async () => {
    writeFileSync(join(root, "knowledge/concepts/symlink-fix.md"), "# Symlink fix\n");
    await appendBuffer(root, "S", {
      kind: "tool",
      pid: "t1",
      timestamp: 1,
      toolName: "bash",
      success: false,
      digest: "ENOENT failure please",
    });
    await appendBuffer(root, "S", {
      kind: "tool",
      pid: "t2",
      timestamp: 2,
      toolName: "bash",
      success: true,
      digest: "compile success after symlink-fix landed in main",
    });
    const r = await runAhaPipeline(root, "S", { now: new Date("2026-05-01T00:00:00Z") });
    expect(r.citationErrors).toEqual([]);
  });

  it("does not auto-insert wikilink when no knowledge entry matches", async () => {
    await appendBuffer(root, "S", {
      kind: "tool",
      pid: "t1",
      timestamp: 1,
      toolName: "bash",
      success: false,
      digest: "ENOENT failure please",
    });
    await appendBuffer(root, "S", {
      kind: "tool",
      pid: "t2",
      timestamp: 2,
      toolName: "bash",
      success: true,
      digest: "compile success after some unrelated change yes",
    });
    const r = await runAhaPipeline(root, "S", { now: new Date("2026-05-01T00:00:00Z") });
    const file = readdirSync(join(root, "_dryrun/2026-05-01"))[0];
    const body = readFileSync(join(root, "_dryrun/2026-05-01", file), "utf8");
    expect(body).not.toMatch(/\[\[/);
    expect(r.citationErrors).toEqual([]);
  });
});
