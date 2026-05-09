import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendBuffer, type BufferEntry } from "../src/capture/buffer";

describe("appendBuffer", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-buf-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("creates the buffer directory if missing", async () => {
    const entry: BufferEntry = {
      kind: "prompt",
      pid: "abc",
      timestamp: 1,
      prompt: "hi",
    };
    await appendBuffer(root, "sess-1", entry);
    expect(existsSync(join(root, "daily/.session-buffers/sess-1.jsonl"))).toBe(true);
  });

  it("writes one JSON object per line and appends, never overwrites", async () => {
    const e1: BufferEntry = { kind: "prompt", pid: "p1", timestamp: 1, prompt: "first" };
    const e2: BufferEntry = {
      kind: "tool",
      pid: "p2",
      timestamp: 2,
      toolName: "bash",
      success: true,
      digest: "ok",
    };
    await appendBuffer(root, "sess-1", e1);
    await appendBuffer(root, "sess-1", e2);

    const file = join(root, "daily/.session-buffers/sess-1.jsonl");
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0])).toEqual(e1);
    expect(JSON.parse(lines[1])).toEqual(e2);
  });

  it("isolates separate sessionIds into separate files", async () => {
    await appendBuffer(root, "a", { kind: "prompt", pid: "x", timestamp: 1, prompt: "A" });
    await appendBuffer(root, "b", { kind: "prompt", pid: "y", timestamp: 1, prompt: "B" });
    expect(existsSync(join(root, "daily/.session-buffers/a.jsonl"))).toBe(true);
    expect(existsSync(join(root, "daily/.session-buffers/b.jsonl"))).toBe(true);
  });

  it("rejects sessionIds containing path separators", async () => {
    await expect(
      appendBuffer(root, "../escape", {
        kind: "prompt",
        pid: "p",
        timestamp: 1,
        prompt: "x",
      }),
    ).rejects.toThrow(/sessionId/i);
  });
});
