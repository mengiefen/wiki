/**
 * tests/cli-main.test.ts
 *
 * Tests for src/cli/main.ts — the unified `wiki` Commander CLI.
 *
 * Strategy:
 *   • --help tests run against `dist/cli/main.js` via spawnSync so we verify
 *     the real compiled output (Commander registers descriptions, flags, args).
 *   • Dispatch tests use the exported `buildProgram(deps)` factory so the
 *     underlying script functions can be injected as vi.fn() stubs — no real
 *     wiki root or LLM calls needed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { buildProgram, type CliDeps } from "../src/cli/main.js";

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

const DIST_CLI = join(import.meta.dirname, "..", "dist", "cli", "main.js");

/** Run the compiled CLI with the given args; never throws. */
function wiki(args: string[], env?: Record<string, string>) {
  return spawnSync(process.execPath, [DIST_CLI, ...args], {
    encoding: "utf8",
    env: { ...process.env, WIKI_ROOT: "/tmp/wiki-cli-test", ...env },
  });
}

// ---------------------------------------------------------------------------
// --help: exit code + command listing
// ---------------------------------------------------------------------------

describe("wiki --help", () => {
  it("exits 0", () => {
    expect(wiki(["--help"]).status).toBe(0);
  });

  it("lists every sub-command", () => {
    const { stdout } = wiki(["--help"]);
    for (const cmd of [
      "init", "query", "flush", "lint",
      "report", "learn", "ingest", "compile",
    ]) {
      expect(stdout).toContain(cmd);
    }
  });
});

// ---------------------------------------------------------------------------
// Per-command --help: exits 0 + key flags / args present
// ---------------------------------------------------------------------------

describe("wiki init --help", () => {
  it("exits 0", () => expect(wiki(["init", "--help"]).status).toBe(0));
  it("mentions --root flag", () => expect(wiki(["init", "--help"]).stdout).toContain("--root"));
});

describe("wiki lint --help", () => {
  it("exits 0", () => expect(wiki(["lint", "--help"]).status).toBe(0));
  it("mentions --structural-only", () => expect(wiki(["lint", "--help"]).stdout).toContain("--structural-only"));
  it("mentions --strict", () => expect(wiki(["lint", "--help"]).stdout).toContain("--strict"));
});

describe("wiki query --help", () => {
  it("exits 0", () => expect(wiki(["query", "--help"]).status).toBe(0));
  it("mentions <question> argument", () => expect(wiki(["query", "--help"]).stdout).toContain("question"));
  it("mentions --file-back", () => expect(wiki(["query", "--help"]).stdout).toContain("--file-back"));
});

describe("wiki flush --help", () => {
  it("exits 0", () => expect(wiki(["flush", "--help"]).status).toBe(0));
  it("mentions --transcript", () => expect(wiki(["flush", "--help"]).stdout).toContain("--transcript"));
  it("mentions --inbox", () => expect(wiki(["flush", "--help"]).stdout).toContain("--inbox"));
});

describe("wiki learn --help", () => {
  it("exits 0", () => expect(wiki(["learn", "--help"]).status).toBe(0));
  it("mentions <area> argument", () => expect(wiki(["learn", "--help"]).stdout).toContain("area"));
  it("mentions <text> argument", () => expect(wiki(["learn", "--help"]).stdout).toContain("text"));
});

describe("wiki ingest --help", () => {
  it("exits 0", () => expect(wiki(["ingest", "--help"]).status).toBe(0));
  it("mentions <path> argument", () => expect(wiki(["ingest", "--help"]).stdout).toContain("path"));
});

describe("wiki compile --help", () => {
  it("exits 0", () => expect(wiki(["compile", "--help"]).status).toBe(0));
  it("mentions --all flag", () => expect(wiki(["compile", "--help"]).stdout).toContain("--all"));
});

describe("wiki report --help", () => {
  it("exits 0", () => expect(wiki(["report", "--help"]).status).toBe(0));
  it("mentions --stdout flag", () => expect(wiki(["report", "--help"]).stdout).toContain("--stdout"));
});

// ---------------------------------------------------------------------------
// Unknown command → non-zero exit
// ---------------------------------------------------------------------------

describe("wiki <unknown-command>", () => {
  it("exits non-zero for an unrecognised command", () => {
    expect(wiki(["xyzzy-no-such-command"]).status).not.toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Dispatch tests — buildProgram() with injected stubs
// ---------------------------------------------------------------------------

/** Minimal stub set: every dep is a no-op vi.fn(). */
function makeDeps(overrides: Partial<CliDeps> = {}): CliDeps {
  return {
    wikiRoot: "/tmp/wiki-test",
    treasureRoot: "/tmp/treasure-test",
    initLocal: vi.fn().mockReturnValue({ wikiRoot: "/tmp/wiki-test", dirsCreated: [], configCreated: false }),
    initRoot:  vi.fn().mockReturnValue({ treasureRoot: "/tmp/treasure-test", dirsCreated: [], indexCreated: false }),
    runStructuralLint: vi.fn().mockReturnValue([]),
    runLlmContradictionLint: vi.fn().mockResolvedValue([]),
    lintKnowledgeDir: vi.fn().mockResolvedValue([]),
    runCompile: vi.fn().mockResolvedValue(undefined),
    runIngest: vi.fn().mockReturnValue("/tmp/out.md"),
    runLearn:  vi.fn().mockReturnValue("/tmp/learned.md"),
    runQueryMain: vi.fn().mockResolvedValue({ answer: "ok", tier: "local", formatted: "[local] ok" }),
    runFlush: vi.fn().mockResolvedValue(undefined),
    runInboxFlush: vi.fn().mockResolvedValue(undefined),
    buildSpateReport: vi.fn().mockResolvedValue({ date: "2026-05-01", totalKnowledgeEntries: 0, lintViolations: [] }),
    renderSpateReport: vi.fn().mockReturnValue("# Report\n"),
    ...overrides,
  };
}

/** Parse a command string through Commander without spawning a process. */
async function dispatch(deps: CliDeps, argv: string[]): Promise<void> {
  const program = buildProgram(deps);
  await program.parseAsync(["node", "wiki", ...argv]);
}

describe("buildProgram > init dispatch", () => {
  it("calls initLocal when no --root flag", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["init"]);
    expect(deps.initLocal).toHaveBeenCalledOnce();
    expect(deps.initRoot).not.toHaveBeenCalled();
  });

  it("calls initRoot when --root flag is present", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["init", "--root"]);
    expect(deps.initRoot).toHaveBeenCalledOnce();
    expect(deps.initLocal).not.toHaveBeenCalled();
  });
});

describe("buildProgram > lint dispatch", () => {
  it("calls runStructuralLint", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["lint"]);
    expect(deps.runStructuralLint).toHaveBeenCalledOnce();
  });

  it("calls lintKnowledgeDir", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["lint"]);
    expect(deps.lintKnowledgeDir).toHaveBeenCalledOnce();
  });

  it("calls lintKnowledgeDir even with --structural-only", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["lint", "--structural-only"]);
    expect(deps.lintKnowledgeDir).toHaveBeenCalledOnce();
  });

  it("also calls runLlmContradictionLint when --structural-only is absent", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["lint"]);
    expect(deps.runLlmContradictionLint).toHaveBeenCalledOnce();
  });

  it("skips runLlmContradictionLint when --structural-only is given", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["lint", "--structural-only"]);
    expect(deps.runLlmContradictionLint).not.toHaveBeenCalled();
  });
});

describe("buildProgram > compile dispatch", () => {
  it("calls runCompile", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["compile"]);
    expect(deps.runCompile).toHaveBeenCalledOnce();
  });

  it("passes all:true when --all flag is present", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["compile", "--all"]);
    expect(deps.runCompile).toHaveBeenCalledWith(
      expect.objectContaining({ all: true }),
    );
  });

  it("passes all:false when --all flag is absent", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["compile"]);
    expect(deps.runCompile).toHaveBeenCalledWith(
      expect.objectContaining({ all: false }),
    );
  });
});

describe("buildProgram > learn dispatch", () => {
  it("calls runLearn with area and text", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["learn", "react", "hooks fire on every render"]);
    expect(deps.runLearn).toHaveBeenCalledWith(
      expect.objectContaining({ area: "react", text: "hooks fire on every render" }),
    );
  });
});

describe("buildProgram > ingest dispatch", () => {
  it("calls runIngest with the provided path", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["ingest", "/docs/my-notes.md"]);
    expect(deps.runIngest).toHaveBeenCalledWith(
      expect.objectContaining({ sourcePath: "/docs/my-notes.md" }),
    );
  });
});

describe("buildProgram > flush dispatch", () => {
  it("calls runFlush when --transcript is supplied", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["flush", "--transcript", "/tmp/sess.md"]);
    expect(deps.runFlush).toHaveBeenCalledOnce();
    expect(deps.runInboxFlush).not.toHaveBeenCalled();
  });

  it("calls runInboxFlush when --inbox is supplied", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["flush", "--inbox"]);
    expect(deps.runInboxFlush).toHaveBeenCalledOnce();
    expect(deps.runFlush).not.toHaveBeenCalled();
  });
});

describe("buildProgram > query dispatch", () => {
  it("calls runQueryMain with the question", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["query", "what is ports-first design?"]);
    expect(deps.runQueryMain).toHaveBeenCalledWith(
      expect.objectContaining({ question: "what is ports-first design?" }),
    );
  });
});

describe("buildProgram > report dispatch", () => {
  it("calls buildSpateReport and renderSpateReport", async () => {
    const deps = makeDeps();
    await dispatch(deps, ["report", "--stdout"]);
    expect(deps.buildSpateReport).toHaveBeenCalledOnce();
    expect(deps.renderSpateReport).toHaveBeenCalledOnce();
  });
});
