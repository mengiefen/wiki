import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeManifest, loadManifest, saveManifest, diffManifest } from "../src/lib/manifest.js";

describe("manifest", () => {
  it("computes sha-256 hashes for every .md file in knowledge/", () => {
    const root = mkdtempSync(join(tmpdir(), "wiki-manifest-"));
    const conceptsDir = join(root, "knowledge", "concepts");
    mkdirSync(conceptsDir, { recursive: true });
    writeFileSync(join(conceptsDir, "a.md"), "alpha", "utf8");
    writeFileSync(join(conceptsDir, "b.md"), "beta", "utf8");

    const m = computeManifest(root);
    expect(Object.keys(m).sort()).toEqual([
      "knowledge/concepts/a.md",
      "knowledge/concepts/b.md",
    ]);
    expect(m["knowledge/concepts/a.md"]).toMatch(/^[0-9a-f]{12}$/);
  });

  it("round-trips through saveManifest/loadManifest", () => {
    const root = mkdtempSync(join(tmpdir(), "wiki-manifest-rt-"));
    const data = { "knowledge/x.md": "abc123def456" };
    saveManifest(root, data);
    expect(existsSync(join(root, ".manifest.json"))).toBe(true);
    expect(loadManifest(root)).toEqual(data);
  });

  it("loadManifest returns empty object when file missing", () => {
    const root = mkdtempSync(join(tmpdir(), "wiki-manifest-empty-"));
    expect(loadManifest(root)).toEqual({});
  });

  it("diffManifest reports added, modified, and removed entries", () => {
    const prev = { "a.md": "h1", "b.md": "h2", "c.md": "h3" };
    const next = { "a.md": "h1", "b.md": "h2x", "d.md": "h4" };
    expect(diffManifest(prev, next)).toEqual({
      added: ["d.md"],
      modified: ["b.md"],
      removed: ["c.md"],
    });
  });
});
