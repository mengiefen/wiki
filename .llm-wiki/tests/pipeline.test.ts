import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, existsSync, readFileSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendBuffer } from "../src/capture/buffer";
import { runAhaPipeline } from "../src/capture/pipeline";

describe("runAhaPipeline", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-pl-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("returns empty result for absent buffer", async () => {
    const r = await runAhaPipeline(root, "missing", { now: new Date() });
    expect(r).toEqual({
      mode: "research",
      candidates: [],
      links: {},
      dryRunFiles: [],
      citationErrors: [],
    });
  });

  it("classifies, detects and writes dry-run files end-to-end", async () => {
    await appendBuffer(root, "S1", {
      kind: "tool",
      pid: "t1",
      timestamp: 1,
      toolName: "bash",
      success: false,
      digest: "ENOENT: file not found in dist directory",
    });
    await appendBuffer(root, "S1", {
      kind: "tool",
      pid: "t2",
      timestamp: 2,
      toolName: "bash",
      success: true,
      digest: "compile success after symlink fix on linux runner",
    });
    await appendBuffer(root, "S1", {
      kind: "prompt",
      pid: "p3",
      timestamp: 3,
      prompt: "fix the broken symlink and apply the patch",
    });

    const r = await runAhaPipeline(root, "S1", { now: new Date("2026-05-01T00:00:00Z") });
    expect(r.mode).toBe("fix");
    expect(r.candidates.length).toBeGreaterThan(0);
    expect(r.candidates.some((c) => c.signal === "error_to_fix")).toBe(true);

    const dir = join(root, "_dryrun/2026-05-01");
    expect(existsSync(dir)).toBe(true);
    const files = readdirSync(dir);
    expect(files.length).toBe(r.candidates.length);
    const first = readFileSync(join(dir, files[0]), "utf8");
    expect(first).toContain("type: aha-candidate");
  });

  it("writes nothing when buffer has only short / noisy entries", async () => {
    await appendBuffer(root, "noise", {
      kind: "tool",
      pid: "t1",
      timestamp: 1,
      toolName: "bash",
      success: false,
      digest: "x",
    });
    await appendBuffer(root, "noise", {
      kind: "tool",
      pid: "t2",
      timestamp: 2,
      toolName: "bash",
      success: true,
      digest: "ok",
    });
    const r = await runAhaPipeline(root, "noise", { now: new Date() });
    expect(r.candidates).toEqual([]);
    expect(r.dryRunFiles).toEqual([]);
  });
});
