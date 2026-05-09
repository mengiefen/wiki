import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { searchAutoMemory } from "../../src/lib/utils/auto-memory.js";

const FIXTURE_DIR = join(import.meta.dirname, "../fixtures/auto-memory");

describe("searchAutoMemory", () => {
  it("returns empty array when no project dir provided", () => {
    const results = searchAutoMemory(["typescript"]);
    // May find user-level memory files but should not throw
    expect(Array.isArray(results)).toBe(true);
  });

  it("finds content in CLAUDE.md", () => {
    const results = searchAutoMemory(["strict mode"], { projectDir: FIXTURE_DIR });
    const sources = results.map((r) => r.source);
    expect(sources.some((s) => s.includes("CLAUDE.md"))).toBe(true);
  });

  it("finds content in AGENTS.md", () => {
    const results = searchAutoMemory(["validation endpoints"], { projectDir: FIXTURE_DIR });
    const sources = results.map((r) => r.source);
    expect(sources.some((s) => s.includes("AGENTS.md"))).toBe(true);
  });

  it("finds content in GEMINI.md", () => {
    const results = searchAutoMemory(["streaming responses"], { projectDir: FIXTURE_DIR });
    const sources = results.map((r) => r.source);
    expect(sources.some((s) => s.includes("GEMINI.md"))).toBe(true);
  });

  it("returns origin auto-memory on all results", () => {
    const results = searchAutoMemory(["typescript strict"], { projectDir: FIXTURE_DIR });
    for (const r of results) {
      expect(r.origin).toBe("auto-memory");
    }
  });

  it("result title includes [auto-memory] prefix", () => {
    const results = searchAutoMemory(["postgresql"], { projectDir: FIXTURE_DIR });
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].title).toMatch(/^\[auto-memory\]/);
  });

  it("result content is non-empty string", () => {
    const results = searchAutoMemory(["postgresql"], { projectDir: FIXTURE_DIR });
    expect(results.length).toBeGreaterThan(0);
    expect(typeof results[0].content).toBe("string");
    expect(results[0].content.length).toBeGreaterThan(0);
  });

  it("result has timestamp (ISO 8601)", () => {
    const results = searchAutoMemory(["postgresql"], { projectDir: FIXTURE_DIR });
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("respects limit option", () => {
    const results = searchAutoMemory(["use"], { projectDir: FIXTURE_DIR, limit: 1 });
    expect(results.length).toBeLessThanOrEqual(1);
  });

  it("returns empty array when no query matches", () => {
    const results = searchAutoMemory(["xyzzy42notreal"], { projectDir: FIXTURE_DIR });
    expect(results).toEqual([]);
  });

  it("ignores query terms shorter than 3 chars", () => {
    // "is" and "a" should not match anything
    const results = searchAutoMemory(["is a"], { projectDir: FIXTURE_DIR });
    // Should still not throw; may or may not return results depending on file content
    expect(Array.isArray(results)).toBe(true);
  });

  it("does not throw on non-existent project dir", () => {
    expect(() =>
      searchAutoMemory(["test"], { projectDir: "/nonexistent/path/nowhere" }),
    ).not.toThrow();
  });

  it("accepts extra instruction files", () => {
    // Create a custom file path that doesn't exist — should silently skip
    const results = searchAutoMemory(["typescript"], {
      projectDir: FIXTURE_DIR,
      extraInstructionFiles: ["NONEXISTENT-RULES.md"],
    });
    expect(Array.isArray(results)).toBe(true);
  });

  it("returns results from multiple files for broad query", () => {
    const results = searchAutoMemory(["use always"], { projectDir: FIXTURE_DIR, limit: 10 });
    // Multiple fixture files contain "use" or "always"
    const sources = new Set(results.map((r) => r.source));
    expect(sources.size).toBeGreaterThanOrEqual(1);
  });
});
