import { describe, it, expect } from "vitest";
import { detect } from "../src/capture/aha-detect";
import type { BufferEntry } from "../src/capture/buffer";

const promptE = (text: string, ts: number, pid = `p${ts}`): BufferEntry => ({
  kind: "prompt",
  pid,
  timestamp: ts,
  prompt: text,
});

const toolE = (
  name: string,
  success: boolean,
  ts: number,
  digest = "",
  pid = `t${ts}`,
): BufferEntry => ({
  kind: "tool",
  pid,
  timestamp: ts,
  toolName: name,
  success,
  digest,
});

describe("aha detect", () => {
  it("returns [] for empty buffer", () => {
    expect(detect([], "research")).toEqual([]);
  });

  it("emits error_to_fix when failing tool is followed by success of same family", () => {
    const buf: BufferEntry[] = [
      toolE("bash", false, 1, "ENOENT: file not found"),
      toolE("bash", true, 2, "compile success after symlink fix"),
    ];
    const out = detect(buf, "fix");
    const hit = out.find((c) => c.signal === "error_to_fix");
    expect(hit).toBeDefined();
    expect(hit!.evidence).toContain("compile success");
    expect(hit!.evidencePid).toBe("t1");
    expect(hit!.pid).toBe("t2");
    expect(hit!.mode).toBe("fix");
  });

  it("does not emit error_to_fix without prior failure", () => {
    const buf: BufferEntry[] = [toolE("bash", true, 1, "ok and dandy and verified working")];
    const errs = detect(buf, "fix").filter((c) => c.signal === "error_to_fix");
    expect(errs).toEqual([]);
  });

  it("emits decision_verb on prompts containing decided/chose/etc.", () => {
    const buf: BufferEntry[] = [
      promptE("we decided to use postgres for transactional storage", 1),
      promptE("hi", 2),
    ];
    const out = detect(buf, "feature");
    const hit = out.find((c) => c.signal === "decision_verb");
    expect(hit).toBeDefined();
    expect(hit!.evidence).toContain("decided to use postgres");
  });

  it("quality gate drops candidates with evidence shorter than 20 chars", () => {
    const buf: BufferEntry[] = [
      toolE("bash", false, 1, "x"),
      toolE("bash", true, 2, "ok"), // digest too short
      promptE("we chose X", 3), // prompt too short
    ];
    const out = detect(buf, "fix");
    expect(out).toEqual([]);
  });

  it("truncates evidence to 200 chars max", () => {
    const long = "y".repeat(500);
    const buf: BufferEntry[] = [
      toolE("bash", false, 1, "fail context here for sure"),
      toolE("bash", true, 2, long),
    ];
    const out = detect(buf, "fix");
    expect(out[0].evidence.length).toBe(200);
  });

  it("does not emit duplicate candidates for the same evidencePid", () => {
    const buf: BufferEntry[] = [
      toolE("bash", false, 1, "first error context here please"),
      toolE("bash", true, 2, "first success after the failure occurred"),
      toolE("bash", true, 3, "second success after the failure occurred"),
    ];
    const out = detect(buf, "fix").filter((c) => c.signal === "error_to_fix");
    expect(out).toHaveLength(1);
    expect(out[0].pid).toBe("t2");
  });
});
