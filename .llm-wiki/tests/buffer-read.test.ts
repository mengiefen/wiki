import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendBuffer } from "../src/capture/buffer";
import { readBuffer, listSessions } from "../src/capture/buffer-read";

describe("readBuffer", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-rd-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("returns [] when buffer file is missing", async () => {
    expect(await readBuffer(root, "missing")).toEqual([]);
  });

  it("returns parsed entries in append order", async () => {
    await appendBuffer(root, "s", { kind: "prompt", pid: "p1", timestamp: 1, prompt: "a" });
    await appendBuffer(root, "s", {
      kind: "tool",
      pid: "t1",
      timestamp: 2,
      toolName: "bash",
      success: true,
      digest: "ok ok ok ok ok ok ok ok",
    });
    const entries = await readBuffer(root, "s");
    expect(entries).toHaveLength(2);
    expect(entries[0].kind).toBe("prompt");
    expect(entries[1].kind).toBe("tool");
  });

  it("skips malformed lines without throwing", async () => {
    const { writeFileSync, mkdirSync } = await import("node:fs");
    mkdirSync(join(root, "daily/.session-buffers"), { recursive: true });
    writeFileSync(
      join(root, "daily/.session-buffers/x.jsonl"),
      `${JSON.stringify({ kind: "prompt", pid: "p", timestamp: 1, prompt: "ok" })}\n` +
        `not-json-here\n` +
        `${JSON.stringify({ kind: "prompt", pid: "q", timestamp: 2, prompt: "ok2" })}\n`,
    );
    const entries = await readBuffer(root, "x");
    expect(entries).toHaveLength(2);
  });

  it("rejects unsafe sessionIds", async () => {
    await expect(readBuffer(root, "../../etc")).rejects.toThrow(/sessionId/i);
  });

  it("listSessions returns sessionIds for existing buffer files", async () => {
    await appendBuffer(root, "alpha", { kind: "prompt", pid: "p", timestamp: 1, prompt: "a" });
    await appendBuffer(root, "beta", { kind: "prompt", pid: "p", timestamp: 1, prompt: "b" });
    const sids = (await listSessions(root)).sort();
    expect(sids).toEqual(["alpha", "beta"]);
  });

  it("listSessions returns [] when buffer dir absent", async () => {
    expect(await listSessions(root)).toEqual([]);
  });

  it("listSessions ignores non-jsonl files (counters, etc.)", async () => {
    await appendBuffer(root, "a", { kind: "prompt", pid: "p", timestamp: 1, prompt: "a" });
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(root, "daily/.session-buffers/a.count"), "3");
    const sids = await listSessions(root);
    expect(sids).toEqual(["a"]);
  });
});
