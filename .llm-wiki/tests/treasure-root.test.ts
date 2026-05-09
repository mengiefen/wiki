import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import {
  resolveTreasureRoot,
  treasureRootValid,
  scaffoldTreasureRoot,
} from "../src/lib/treasure-root.js";

// ---------------------------------------------------------------------------
// Shared tmp dir
// ---------------------------------------------------------------------------

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "treasure-root-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
  delete process.env.WIKI_TREASURE_ROOT;
});

// ---------------------------------------------------------------------------
// resolveTreasureRoot
// ---------------------------------------------------------------------------

describe("resolveTreasureRoot", () => {
  it("expands the default ~/uV/treasure path", () => {
    delete process.env.WIKI_TREASURE_ROOT;
    const result = resolveTreasureRoot();
    expect(result).toBe(join(homedir(), "uV/treasure"));
  });

  it("respects WIKI_TREASURE_ROOT env var", () => {
    process.env.WIKI_TREASURE_ROOT = "/custom/treasure";
    expect(resolveTreasureRoot()).toBe("/custom/treasure");
  });

  it("explicit override takes priority over env var", () => {
    process.env.WIKI_TREASURE_ROOT = "/env/treasure";
    expect(resolveTreasureRoot("/explicit/root")).toBe("/explicit/root");
  });

  it("expands ~ in an explicit override", () => {
    expect(resolveTreasureRoot("~/mytreasure")).toBe(
      join(homedir(), "mytreasure"),
    );
  });

  it("returns absolute path unchanged", () => {
    expect(resolveTreasureRoot("/abs/path")).toBe("/abs/path");
  });
});

// ---------------------------------------------------------------------------
// treasureRootValid
// ---------------------------------------------------------------------------

describe("treasureRootValid", () => {
  it("returns false when directory does not exist", () => {
    expect(treasureRootValid(join(tmp, "nonexistent"))).toBe(false);
  });

  it("returns false when directory exists but has no knowledge/ subdir", () => {
    expect(treasureRootValid(tmp)).toBe(false);
  });

  it("returns true when directory has a knowledge/ subdir", async () => {
    await mkdir(join(tmp, "knowledge"), { recursive: true });
    expect(treasureRootValid(tmp)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// scaffoldTreasureRoot
// ---------------------------------------------------------------------------

describe("scaffoldTreasureRoot", () => {
  const EXPECTED_SUBDIRS = [
    "concepts",
    "decisions",
    "patterns",
    "pitfalls",
    "learned",
  ] as const;

  it("creates all required subdirectories under knowledge/", () => {
    scaffoldTreasureRoot(tmp);
    for (const sub of EXPECTED_SUBDIRS) {
      expect(existsSync(join(tmp, "knowledge", sub))).toBe(true);
    }
  });

  it("creates a knowledge/index.md stub with the correct header", () => {
    scaffoldTreasureRoot(tmp);
    const indexPath = join(tmp, "knowledge", "index.md");
    expect(existsSync(indexPath)).toBe(true);
    const content = readFileSync(indexPath, "utf8");
    expect(content).toContain("# Root Knowledge Index");
  });

  it("index.md contains section headers for each category", () => {
    scaffoldTreasureRoot(tmp);
    const content = readFileSync(join(tmp, "knowledge", "index.md"), "utf8");
    for (const section of ["concepts", "decisions", "patterns", "pitfalls"]) {
      expect(content).toContain(`## ${section}`);
    }
  });

  it("is idempotent — safe to call twice", () => {
    scaffoldTreasureRoot(tmp);
    expect(() => scaffoldTreasureRoot(tmp)).not.toThrow();
    // dirs still intact
    for (const sub of EXPECTED_SUBDIRS) {
      expect(existsSync(join(tmp, "knowledge", sub))).toBe(true);
    }
  });

  /**
   * This test exercises the compiled dist/ output via a child process to
   * catch any `require()` / ESM incompatibilities that vitest's module layer
   * masks at source level.
   */
  it("scaffolds correctly from the compiled dist output (no require bug)", () => {
    const out = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        [
          `import { scaffoldTreasureRoot } from "./dist/lib/treasure-root.js";`,
          `import { existsSync } from "node:fs";`,
          `scaffoldTreasureRoot(${JSON.stringify(tmp)});`,
          `console.log(existsSync(${JSON.stringify(join(tmp, "knowledge", "index.md"))}));`,
        ].join("\n"),
      ],
      { cwd: join(import.meta.dirname, ".."), encoding: "utf8" },
    );
    expect(out.trim()).toBe("true");
  });

  it("does not overwrite an existing index.md", () => {
    scaffoldTreasureRoot(tmp);
    const indexPath = join(tmp, "knowledge", "index.md");
    writeFileSync(indexPath, "# Custom content", "utf8");
    scaffoldTreasureRoot(tmp); // second call — must not overwrite
    expect(readFileSync(indexPath, "utf8")).toBe("# Custom content");
  });
});
