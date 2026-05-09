import { describe, it, expect } from "vitest";
import { classify } from "../src/capture/classify";
import type { BufferEntry } from "../src/capture/buffer";

const prompt = (text: string, ts = 1): BufferEntry => ({
  kind: "prompt",
  pid: "p",
  timestamp: ts,
  prompt: text,
});

const tool = (name: string, success = true, ts = 1): BufferEntry => ({
  kind: "tool",
  pid: "t",
  timestamp: ts,
  toolName: name,
  success,
  digest: "",
});

describe("classify", () => {
  it("returns 'research' on empty buffer", () => {
    expect(classify([])).toBe("research");
  });

  it("classifies debug when error/stack-trace prompts and test tools dominate", () => {
    const buf: BufferEntry[] = [
      prompt("got a stack trace, the test fails"),
      prompt("regression in module X"),
      tool("run"),
      tool("get_errors"),
      tool("test"),
    ];
    expect(classify(buf)).toBe("debug");
  });

  it("classifies fix when fix verbs + edit tools dominate", () => {
    const buf: BufferEntry[] = [
      prompt("please fix this and patch the bug"),
      prompt("apply a workaround"),
      tool("apply_patch"),
      tool("str_replace"),
      tool("edit"),
    ];
    expect(classify(buf)).toBe("fix");
  });

  it("classifies feature when implement/build prompts + create tools dominate", () => {
    const buf: BufferEntry[] = [
      prompt("implement a new module"),
      prompt("design and build the pipeline"),
      tool("create_file"),
      tool("write"),
      tool("new"),
    ];
    expect(classify(buf)).toBe("feature");
  });

  it("classifies research when read/search tools dominate", () => {
    const buf: BufferEntry[] = [
      prompt("compare X vs Y best practice"),
      prompt("how does the linker work"),
      tool("read_file"),
      tool("grep_search"),
      tool("fetch_webpage"),
    ];
    expect(classify(buf)).toBe("research");
  });

  it("ignores casing and partial words", () => {
    const buf: BufferEntry[] = [prompt("FIX the typo and IMPLEMENT new tests")];
    // fix + feature keywords; no tools → tie broken by MODES order (fix before feature)
    const out = classify(buf);
    expect(["fix", "feature"]).toContain(out);
  });
});
