import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildAdditionalContext } from "../src/hooks/session-start";

describe("buildAdditionalContext", () => {
  it("joins hot, today, and index in that order", () => {
    const root = mkdtempSync(join(tmpdir(), "wiki-"));
    mkdirSync(join(root, "knowledge"), { recursive: true });
    mkdirSync(join(root, "daily"), { recursive: true });

    writeFileSync(join(root, "knowledge", "hot.md"), "HOT");
    writeFileSync(join(root, "daily", "2026-04-29.md"), "TODAY");
    writeFileSync(join(root, "knowledge", "index.md"), "INDEX");

    const out = buildAdditionalContext({
      wikiRoot: root,
      now: new Date("2026-04-29T12:00:00.000Z"),
    });

    expect(out).toBe("HOT\n---\nTODAY\n---\nINDEX");
  });

  it("enforces size limits per source", () => {
    const root = mkdtempSync(join(tmpdir(), "wiki-"));
    mkdirSync(join(root, "knowledge"), { recursive: true });
    mkdirSync(join(root, "daily"), { recursive: true });

    writeFileSync(join(root, "knowledge", "hot.md"), "H".repeat(9000));
    writeFileSync(join(root, "daily", "2026-04-29.md"), "D".repeat(9000));
    writeFileSync(join(root, "knowledge", "index.md"), "I".repeat(30000));

    const out = buildAdditionalContext({
      wikiRoot: root,
      now: new Date("2026-04-29T12:00:00.000Z"),
    });

    const [hot, daily, index] = out.split("\n---\n");
    expect(hot.length).toBe(5000);
    expect(daily.length).toBe(3000);
    expect(index.length).toBe(15000);
  });
});
