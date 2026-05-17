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

  // ── test_pass_after_fail ────────────────────────────────────────────────

  it("emits test_pass_after_fail when a test runner fails then passes", () => {
    const buf: BufferEntry[] = [
      toolE("vitest", false, 1, "2 tests failed: auth.test.ts line 42 assertion error"),
      toolE("vitest", true, 2, "all 47 tests passed after fixing null check in auth"),
    ];
    const out = detect(buf, "fix");
    const hit = out.find((c) => c.signal === "test_pass_after_fail");
    expect(hit).toBeDefined();
    expect(hit!.evidence).toContain("all 47 tests passed");
    expect(hit!.evidencePid).toBe("t1");
    expect(hit!.pid).toBe("t2");
    expect(hit!.mode).toBe("fix");
  });

  it("test_pass_after_fail does not fire for non-test tool pairs", () => {
    const buf: BufferEntry[] = [
      toolE("bash", false, 1, "ENOENT: file not found — build failed here"),
      toolE("bash", true, 2, "compile success after the symlink fix applied"),
    ];
    const out = detect(buf, "fix");
    expect(out.filter((c) => c.signal === "test_pass_after_fail")).toHaveLength(0);
    // error_to_fix still fires for non-test tools
    expect(out.filter((c) => c.signal === "error_to_fix")).toHaveLength(1);
  });

  it("test_pass_after_fail deduplicates — one candidate per failing test call", () => {
    const buf: BufferEntry[] = [
      toolE("vitest", false, 1, "tests failed: auth broken for some reason here"),
      toolE("vitest", true, 2, "tests now passing after the auth fix applied ok"),
      toolE("vitest", true, 3, "tests still passing after cleanup run finished ok"),
    ];
    const out = detect(buf, "fix").filter((c) => c.signal === "test_pass_after_fail");
    expect(out).toHaveLength(1);
    expect(out[0].pid).toBe("t2"); // first success wins
  });

  // ── novel_term ────────────────────────────────────────────────────

  it("emits novel_term for backtick-wrapped term not in knowledge index", () => {
    const buf: BufferEntry[] = [
      promptE("we need to implement the `SessionEndHook` pattern here carefully now", 1),
    ];
    const out = detect(buf, "feature", new Map());
    const hit = out.find((c) => c.signal === "novel_term");
    expect(hit).toBeDefined();
    expect(hit!.evidence).toContain("SessionEndHook");
  });

  it("does not emit novel_term when the term already exists as a slug in the index", () => {
    const index = new Map([
      ["session-end-hook", { path: "/k/session-end-hook.md", relPath: "concepts/session-end-hook.md", aliases: [] }],
    ]);
    const buf: BufferEntry[] = [
      promptE("we need to implement the `SessionEndHook` pattern here carefully now", 1),
    ];
    const out = detect(buf, "feature", index);
    expect(out.filter((c) => c.signal === "novel_term")).toHaveLength(0);
  });

  it("does not emit novel_term when the term matches an alias in the index", () => {
    const index = new Map([
      ["ports-first", { path: "/k/ports-first.md", relPath: "concepts/ports-first.md", aliases: ["portsfirstdesign", "ports-first-design"] }],
    ]);
    const buf: BufferEntry[] = [
      promptE("the PortsFirstDesign principle keeps adapters out of domain layer here", 1),
    ];
    const out = detect(buf, "research", index);
    expect(out.filter((c) => c.signal === "novel_term")).toHaveLength(0);
  });

  it("emits novel_term for a CamelCase compound entity not in the index", () => {
    const buf: BufferEntry[] = [
      promptE("the PortsFirstDesign approach keeps domain logic isolated from the adapters always", 1),
    ];
    const out = detect(buf, "research", new Map());
    const hit = out.find((c) => c.signal === "novel_term");
    expect(hit).toBeDefined();
    expect(hit!.evidence).toContain("PortsFirstDesign");
  });

  it("does not emit novel_term for single-character backtick terms", () => {
    const buf: BufferEntry[] = [
      promptE("we should use `x` as the variable name in this case here always", 1),
    ];
    const out = detect(buf, "feature", new Map());
    expect(out.filter((c) => c.signal === "novel_term")).toHaveLength(0);
  });

  it("emits only one novel_term candidate when the same term appears in multiple prompts", () => {
    const buf: BufferEntry[] = [
      promptE("let us build the `AhaDetector` module for this feature now", 1),
      promptE("the `AhaDetector` should run on every session end here", 2),
    ];
    const out = detect(buf, "feature", new Map()).filter((c) => c.signal === "novel_term");
    expect(out).toHaveLength(1);
    expect(out[0].pid).toBe("p1"); // first occurrence wins
  });

  it("error_to_fix does not fire for test-tool pairs — carved out to test_pass_after_fail", () => {
    const buf: BufferEntry[] = [
      toolE("vitest", false, 1, "2 tests failed: auth assertion error long enough"),
      toolE("vitest", true, 2, "all tests passed after fixing null check in auth"),
    ];
    const out = detect(buf, "fix");
    expect(out.filter((c) => c.signal === "error_to_fix")).toHaveLength(0);
    expect(out.filter((c) => c.signal === "test_pass_after_fail")).toHaveLength(1);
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
