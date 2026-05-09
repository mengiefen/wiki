import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle as promptLogger } from "../src/hooks/handlers/prompt-logger";
import { handle as toolLogger } from "../src/hooks/handlers/tool-logger";

function ctx(root: string) {
  return { wikiRoot: root, now: new Date() };
}

describe("handlers/prompt-logger", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-pl-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("appends a prompt entry with a PID and returns null", async () => {
    const out = await promptLogger(
      { timestamp: 42, cwd: "/x", sessionId: "abc", prompt: "hello world" },
      ctx(root),
    );
    expect(out).toBeNull();

    const file = join(root, "daily/.session-buffers/abc.jsonl");
    const entry = JSON.parse(readFileSync(file, "utf8").trim());
    expect(entry.kind).toBe("prompt");
    expect(entry.prompt).toBe("hello world");
    expect(entry.timestamp).toBe(42);
    expect(entry.pid).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe("handlers/tool-logger", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-tl-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("appends a tool entry and truncates digest to 4000 chars", async () => {
    const huge = "y".repeat(10_000);
    await toolLogger(
      {
        timestamp: 7,
        cwd: "/x",
        sessionId: "sess",
        toolName: "bash",
        toolArgs: { command: "ls" },
        toolResult: { resultType: "success", textResultForLlm: huge },
      },
      ctx(root),
    );
    const file = join(root, "daily/.session-buffers/sess.jsonl");
    const entry = JSON.parse(readFileSync(file, "utf8").trim());
    expect(entry.kind).toBe("tool");
    expect(entry.toolName).toBe("bash");
    expect(entry.success).toBe(true);
    expect(entry.digest.length).toBe(4_000);
  });

  it("records success=false when resultType is error", async () => {
    await toolLogger(
      {
        timestamp: 1,
        cwd: "/x",
        sessionId: "sess2",
        toolName: "bash",
        toolArgs: {},
        toolResult: { resultType: "error", textResultForLlm: "boom" },
      },
      ctx(root),
    );
    const file = join(root, "daily/.session-buffers/sess2.jsonl");
    const entry = JSON.parse(readFileSync(file, "utf8").trim());
    expect(entry.success).toBe(false);
    expect(entry.digest).toBe("boom");
  });
});
