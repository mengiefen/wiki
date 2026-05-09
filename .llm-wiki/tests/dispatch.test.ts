import { describe, it, expect, beforeEach, vi } from "vitest";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dispatch } from "../src/hooks/dispatch";

describe("dispatch", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-disp-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("returns null and writes nothing for unknown event", async () => {
    const out = await dispatch("unknown-event", "{}", { wikiRoot: root, now: new Date() });
    expect(out).toBeNull();
  });

  it("routes userPromptSubmitted to prompt-logger and writes buffer", async () => {
    const input = JSON.stringify({
      timestamp: 1,
      cwd: "/x",
      sessionId: "sX",
      prompt: "hello",
    });
    const out = await dispatch("userPromptSubmitted", input, { wikiRoot: root, now: new Date() });
    expect(out).toBeNull();
    expect(existsSync(join(root, "daily/.session-buffers/sX.jsonl"))).toBe(true);
  });

  it("routes preToolUse and returns deny output for destructive command", async () => {
    const input = JSON.stringify({
      timestamp: 1,
      cwd: "/x",
      sessionId: "s",
      toolName: "bash",
      toolArgs: { command: "rm -rf /" },
    });
    const out = await dispatch("preToolUse", input, { wikiRoot: root, now: new Date() });
    expect(out).toEqual({
      permissionDecision: "deny",
      permissionDecisionReason: expect.stringMatching(/destructive/i),
    });
  });

  it("routes postToolUse and persists tool entry", async () => {
    const input = JSON.stringify({
      timestamp: 2,
      cwd: "/x",
      sessionId: "sP",
      toolName: "bash",
      toolArgs: {},
      toolResult: { resultType: "success", textResultForLlm: "ok" },
    });
    await dispatch("postToolUse", input, { wikiRoot: root, now: new Date() });
    const entry = JSON.parse(
      readFileSync(join(root, "daily/.session-buffers/sP.jsonl"), "utf8").trim(),
    );
    expect(entry.kind).toBe("tool");
  });

  it("returns sessionStart additionalContext when files exist", async () => {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(join(root, "knowledge"), { recursive: true });
    writeFileSync(join(root, "knowledge/hot.md"), "HOT");
    const input = JSON.stringify({ timestamp: 1, cwd: "/x", source: "new" });
    const out = await dispatch("sessionStart", input, {
      wikiRoot: root,
      now: new Date("2026-05-01T00:00:00Z"),
    });
    expect(out).toEqual({ additionalContext: "HOT" });
  });

  it("does not throw when stdin is empty for events with optional payload", async () => {
    const out = await dispatch("errorOccurred", "", { wikiRoot: root, now: new Date() });
    expect(out).toBeNull();
  });

  it("returns null on handler error (never crashes)", async () => {
    // malformed JSON is caught and reported; dispatcher must not throw
    const out = await dispatch("userPromptSubmitted", "{not json", {
      wikiRoot: root,
      now: new Date(),
    });
    expect(out).toBeNull();
  });

  it("invokes injected sessionEnd spawn with session and reason flags", async () => {
    const spawnFn = vi.fn();
    const input = JSON.stringify({
      timestamp: 1,
      cwd: "/x",
      sessionId: "abc",
      reason: "complete",
    });
    await dispatch("sessionEnd", input, {
      wikiRoot: root,
      now: new Date(),
      sessionEndSpawn: spawnFn,
    });
    expect(spawnFn).toHaveBeenCalledOnce();
    const [, args] = spawnFn.mock.calls[0];
    expect(args).toContain("abc");
    expect(args).toContain("--promote");
  });
});
