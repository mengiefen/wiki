import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  initLocal,
  initRoot,
  LOCAL_KNOWLEDGE_SUBDIRS,
  LOCAL_EXTRA_DIRS,
} from "../src/scripts/wiki-init.js";

// ---------------------------------------------------------------------------
// Shared tmp dir
// ---------------------------------------------------------------------------

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "wiki-init-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// initLocal — directory structure
// ---------------------------------------------------------------------------

describe("initLocal > directory structure", () => {
  it("creates every knowledge/ subdirectory", () => {
    initLocal(tmp);
    for (const sub of LOCAL_KNOWLEDGE_SUBDIRS) {
      expect(existsSync(join(tmp, "knowledge", sub))).toBe(true);
    }
  });

  it("creates inbox/ and daily/ directories", () => {
    initLocal(tmp);
    for (const dir of LOCAL_EXTRA_DIRS) {
      expect(existsSync(join(tmp, dir))).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// initLocal — stub files
// ---------------------------------------------------------------------------

describe("initLocal > stub files", () => {
  it("creates knowledge/index.md with a heading", () => {
    initLocal(tmp);
    const content = readFileSync(join(tmp, "knowledge", "index.md"), "utf8");
    expect(content).toContain("# Knowledge Index");
  });

  it("creates knowledge/hot.md with a heading", () => {
    initLocal(tmp);
    const content = readFileSync(join(tmp, "knowledge", "hot.md"), "utf8");
    expect(content).toContain("# Hot");
  });

  it("creates knowledge/log.md with a heading", () => {
    initLocal(tmp);
    const content = readFileSync(join(tmp, "knowledge", "log.md"), "utf8");
    expect(content).toContain("# Knowledge Log");
  });
});

// ---------------------------------------------------------------------------
// initLocal — wiki.config.json
// ---------------------------------------------------------------------------

describe("initLocal > wiki.config.json", () => {
  it("creates wiki.config.json", () => {
    initLocal(tmp);
    expect(existsSync(join(tmp, "wiki.config.json"))).toBe(true);
  });

  it("config JSON is valid and parseable", () => {
    initLocal(tmp);
    const raw = readFileSync(join(tmp, "wiki.config.json"), "utf8");
    expect(() => JSON.parse(raw)).not.toThrow();
  });

  it("config contains the root.path key pointing at the treasure root", () => {
    const treasureRoot = "/custom/treasure";
    initLocal(tmp, { treasureRoot });
    const cfg = JSON.parse(readFileSync(join(tmp, "wiki.config.json"), "utf8"));
    expect(cfg.root?.path).toBe(treasureRoot);
  });

  it("config root.fallback defaults to true", () => {
    initLocal(tmp);
    const cfg = JSON.parse(readFileSync(join(tmp, "wiki.config.json"), "utf8"));
    expect(cfg.root?.fallback).toBe(true);
  });

  it("does not overwrite an existing wiki.config.json", () => {
    const existingCfg = { myCustomKey: 42 };
    writeFileSync(
      join(tmp, "wiki.config.json"),
      JSON.stringify(existingCfg),
      "utf8",
    );
    initLocal(tmp);
    const raw = readFileSync(join(tmp, "wiki.config.json"), "utf8");
    expect(JSON.parse(raw)).toEqual(existingCfg);
  });
});

// ---------------------------------------------------------------------------
// initLocal — return value
// ---------------------------------------------------------------------------

describe("initLocal > return value", () => {
  it("reports the wikiRoot path", () => {
    const result = initLocal(tmp);
    expect(result.wikiRoot).toBe(tmp);
  });

  it("lists newly created dirs", () => {
    const result = initLocal(tmp);
    expect(result.dirsCreated.length).toBeGreaterThan(0);
  });

  it("reports configCreated=true on first run", () => {
    const result = initLocal(tmp);
    expect(result.configCreated).toBe(true);
  });

  it("reports configCreated=false when config already existed", () => {
    writeFileSync(join(tmp, "wiki.config.json"), "{}", "utf8");
    const result = initLocal(tmp);
    expect(result.configCreated).toBe(false);
  });

  it("is idempotent — second call does not throw", () => {
    initLocal(tmp);
    expect(() => initLocal(tmp)).not.toThrow();
  });

  it("second call has empty dirsCreated (nothing new to make)", () => {
    initLocal(tmp);
    const result = initLocal(tmp);
    expect(result.dirsCreated).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// initRoot — delegates to scaffoldTreasureRoot
// ---------------------------------------------------------------------------

describe("initRoot > directory structure", () => {
  it("creates all treasure root subdirectories", () => {
    initRoot(tmp);
    for (const sub of ["concepts", "decisions", "patterns", "pitfalls", "learned"]) {
      expect(existsSync(join(tmp, "knowledge", sub))).toBe(true);
    }
  });

  it("creates knowledge/index.md with root heading", () => {
    initRoot(tmp);
    const content = readFileSync(join(tmp, "knowledge", "index.md"), "utf8");
    expect(content).toContain("# Root Knowledge Index");
  });

  it("is idempotent — second call does not throw", () => {
    initRoot(tmp);
    expect(() => initRoot(tmp)).not.toThrow();
  });

  it("does not overwrite an existing index.md", () => {
    initRoot(tmp);
    const indexPath = join(tmp, "knowledge", "index.md");
    writeFileSync(indexPath, "# My Custom Root", "utf8");
    initRoot(tmp);
    expect(readFileSync(indexPath, "utf8")).toBe("# My Custom Root");
  });
});

describe("initRoot > return value", () => {
  it("reports the treasureRoot path", () => {
    const result = initRoot(tmp);
    expect(result.treasureRoot).toBe(tmp);
  });

  it("reports indexCreated=true on first run", () => {
    const result = initRoot(tmp);
    expect(result.indexCreated).toBe(true);
  });

  it("reports indexCreated=false when index already exists", () => {
    initRoot(tmp);
    const result = initRoot(tmp);
    expect(result.indexCreated).toBe(false);
  });

  it("lists dirs created on first run", () => {
    const result = initRoot(tmp);
    expect(result.dirsCreated.length).toBeGreaterThan(0);
  });

  it("lists no dirs on second run (all exist)", () => {
    initRoot(tmp);
    const result = initRoot(tmp);
    expect(result.dirsCreated).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// CLI integration — dist/ output via child process
// ---------------------------------------------------------------------------

describe("CLI integration (dist/)", () => {
  it("wiki-init.js --root exits 0 and creates treasure dirs", () => {
    const treasureRoot = join(tmp, "treasure");
    let stdout = "";
    expect(() => {
      stdout = execFileSync(
        process.execPath,
        [join(import.meta.dirname, "..", "dist", "scripts", "wiki-init.js"), "--root"],
        {
          env: { ...process.env, WIKI_TREASURE_ROOT: treasureRoot },
          encoding: "utf8",
        },
      );
    }).not.toThrow();

    // treasure dirs created
    for (const sub of ["concepts", "decisions", "patterns", "pitfalls", "learned"]) {
      expect(existsSync(join(treasureRoot, "knowledge", sub))).toBe(true);
    }
    // human-readable output
    expect(stdout).toContain("✓");
  });

  it("wiki-init.js (local) exits 0 and creates wiki dirs", () => {
    let stdout = "";
    expect(() => {
      stdout = execFileSync(
        process.execPath,
        [join(import.meta.dirname, "..", "dist", "scripts", "wiki-init.js")],
        {
          cwd: tmp,
          encoding: "utf8",
        },
      );
    }).not.toThrow();

    expect(existsSync(join(tmp, ".llm-wiki", "knowledge", "concepts"))).toBe(true);
    expect(stdout).toContain("✓");
  });
});
