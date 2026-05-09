import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildWikiHooks } from "../src/sdk/attach-hooks";

describe("buildWikiHooks", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-sdk-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("returns all six handler keys", () => {
    const hooks = buildWikiHooks({ wikiRoot: root, sessionId: "s" });
    expect(Object.keys(hooks).sort()).toEqual(
      [
        "onSessionStart",
        "onUserPromptSubmitted",
        "onPreToolUse",
        "onPostToolUse",
        "onSessionEnd",
        "onErrorOccurred",
      ].sort(),
    );
  });

  it("onUserPromptSubmitted appends to buffer with the bound sessionId", async () => {
    const hooks = buildWikiHooks({ wikiRoot: root, sessionId: "sdk-1" });
    const result = await hooks.onUserPromptSubmitted!(
      { prompt: "hi", timestamp: 5 },
      { sessionId: "ignored-by-shim" },
    );
    expect(result).toBeNull();
    expect(existsSync(join(root, "daily/.session-buffers/sdk-1.jsonl"))).toBe(true);
  });

  it("onPostToolUse persists tool entry", async () => {
    const hooks = buildWikiHooks({ wikiRoot: root, sessionId: "sdk-2" });
    await hooks.onPostToolUse!(
      {
        timestamp: 1,
        toolName: "bash",
        toolArgs: {},
        toolResult: { resultType: "success", textResultForLlm: "ok" },
      },
      { sessionId: "ignored" },
    );
    const entry = JSON.parse(
      readFileSync(join(root, "daily/.session-buffers/sdk-2.jsonl"), "utf8").trim(),
    );
    expect(entry.toolName).toBe("bash");
  });

  it("onPreToolUse denies destructive bash", async () => {
    const hooks = buildWikiHooks({ wikiRoot: root, sessionId: "x" });
    const out = await hooks.onPreToolUse!(
      { timestamp: 1, toolName: "bash", toolArgs: { command: "rm -rf /" } },
      { sessionId: "x" },
    );
    expect(out.permissionDecision).toBe("deny");
  });

  it("onPreToolUse returns allow-shape for safe tools", async () => {
    const hooks = buildWikiHooks({ wikiRoot: root, sessionId: "x" });
    const out = await hooks.onPreToolUse!(
      { timestamp: 1, toolName: "read_file", toolArgs: {} },
      { sessionId: "x" },
    );
    expect(out).toEqual({});
  });

  it("onErrorOccurred is a no-op returning null", async () => {
    const hooks = buildWikiHooks({ wikiRoot: root, sessionId: "x" });
    const out = await hooks.onErrorOccurred!(
      {
        timestamp: 1,
        errorContext: "tool",
        error: "boom",
        recoverable: false,
      },
      { sessionId: "x" },
    );
    expect(out).toBeNull();
  });
});
