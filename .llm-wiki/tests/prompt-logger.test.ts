import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendPromptEvent, resolveTmpSessionLogPath } from "../src/hooks/prompt-logger";

describe("prompt logger", () => {
  it("resolves temp log path under daily", () => {
    const p = resolveTmpSessionLogPath("/tmp/wiki", "abc123");
    expect(p).toBe("/tmp/wiki/daily/.tmp-abc123.log.ndjson");
  });

  it("appends ndjson entries", () => {
    const root = mkdtempSync(join(tmpdir(), "wiki-"));
    const logPath = resolveTmpSessionLogPath(root, "session-1");

    appendPromptEvent(logPath, "prompt", "hello", "2026-04-29T08:00:00.000Z");
    appendPromptEvent(logPath, "tool", "search", "2026-04-29T08:01:00.000Z");

    const lines = readFileSync(logPath, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);

    const first = JSON.parse(lines[0]);
    const second = JSON.parse(lines[1]);

    expect(first).toEqual({
      ts: "2026-04-29T08:00:00.000Z",
      event: "prompt",
      payload: "hello",
    });
    expect(second.event).toBe("tool");
    expect(second.payload).toBe("search");
  });
});
