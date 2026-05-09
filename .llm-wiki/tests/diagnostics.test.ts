import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeDiagnostic } from "../src/lib/diagnostics";

describe("writeDiagnostic", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-diag-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("writes to file when sink=file", async () => {
    const stderr: string[] = [];
    await writeDiagnostic(
      { sink: "file" },
      root,
      { event: "userPromptSubmitted", message: "boom" },
      (s) => stderr.push(s),
    );
    const path = join(root, "daily/.diagnostics.jsonl");
    expect(existsSync(path)).toBe(true);
    const entry = JSON.parse(readFileSync(path, "utf8").trim());
    expect(entry.event).toBe("userPromptSubmitted");
    expect(entry.message).toBe("boom");
    expect(typeof entry.timestamp).toBe("number");
    expect(stderr).toHaveLength(0);
  });

  it("writes to stderr when sink=stderr", async () => {
    const stderr: string[] = [];
    await writeDiagnostic(
      { sink: "stderr" },
      root,
      { event: "preToolUse", message: "x" },
      (s) => stderr.push(s),
    );
    expect(stderr.length).toBe(1);
    expect(stderr[0]).toMatch(/preToolUse/);
    expect(existsSync(join(root, "daily/.diagnostics.jsonl"))).toBe(false);
  });

  it("writes to both when sink=both", async () => {
    const stderr: string[] = [];
    await writeDiagnostic(
      { sink: "both" },
      root,
      { event: "sessionEnd", message: "y" },
      (s) => stderr.push(s),
    );
    expect(stderr.length).toBe(1);
    expect(existsSync(join(root, "daily/.diagnostics.jsonl"))).toBe(true);
  });
});
