import { describe, it, expect, beforeEach, vi } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dispatch } from "../src/hooks/dispatch";
import { DEFAULT_CONFIG } from "../src/lib/config";

describe("dispatch (config-aware)", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-disp2-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("triggers watermark flush after configured tool count", async () => {
    const spawn = vi.fn();
    const cfg = {
      ...DEFAULT_CONFIG,
      flush: { onSessionEnd: true, watermarkToolCount: 2 },
    };
    const baseInput = (ts: number) =>
      JSON.stringify({
        timestamp: ts,
        cwd: "/x",
        sessionId: "WM",
        toolName: "bash",
        toolArgs: {},
        toolResult: { resultType: "success", textResultForLlm: "" },
      });

    await dispatch("postToolUse", baseInput(1), {
      wikiRoot: root,
      now: new Date(),
      config: cfg,
      sessionEndSpawn: spawn,
    });
    expect(spawn).not.toHaveBeenCalled();

    await dispatch("postToolUse", baseInput(2), {
      wikiRoot: root,
      now: new Date(),
      config: cfg,
      sessionEndSpawn: spawn,
    });
    expect(spawn).toHaveBeenCalledOnce();
    const [, args] = spawn.mock.calls[0];
    expect(args).toContain("--session");
    expect(args).toContain("--promote");

    // counter resets so next watermark starts fresh
    await dispatch("postToolUse", baseInput(3), {
      wikiRoot: root,
      now: new Date(),
      config: cfg,
      sessionEndSpawn: spawn,
    });
    expect(spawn).toHaveBeenCalledOnce();
  });

  it("does not trigger watermark when watermarkToolCount is null", async () => {
    const spawn = vi.fn();
    for (let i = 0; i < 5; i++) {
      await dispatch(
        "postToolUse",
        JSON.stringify({
          timestamp: i,
          cwd: "/x",
          sessionId: "NW",
          toolName: "bash",
          toolArgs: {},
          toolResult: { resultType: "success", textResultForLlm: "" },
        }),
        { wikiRoot: root, now: new Date(), sessionEndSpawn: spawn },
      );
    }
    expect(spawn).not.toHaveBeenCalled();
  });

  it("writes diagnostics to file when config.diagnostics.sink=file", async () => {
    const cfg = {
      ...DEFAULT_CONFIG,
      diagnostics: { sink: "file" as const },
    };
    await dispatch("userPromptSubmitted", "{not json", {
      wikiRoot: root,
      now: new Date(),
      config: cfg,
    });
    const path = join(root, "daily/.diagnostics.jsonl");
    expect(existsSync(path)).toBe(true);
    const entry = JSON.parse(readFileSync(path, "utf8").trim());
    expect(entry.event).toBe("userPromptSubmitted");
  });

  it("does not skip sessionEnd flush when onSessionEnd=false", async () => {
    const spawn = vi.fn();
    const cfg = {
      ...DEFAULT_CONFIG,
      flush: { onSessionEnd: false, watermarkToolCount: null },
    };
    await dispatch(
      "sessionEnd",
      JSON.stringify({ timestamp: 1, cwd: "/x", sessionId: "X", reason: "complete" }),
      { wikiRoot: root, now: new Date(), config: cfg, sessionEndSpawn: spawn },
    );
    expect(spawn).not.toHaveBeenCalled();
  });
});
