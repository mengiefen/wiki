import { describe, expect, it, vi } from "vitest";
import { buildSessionConfig } from "../src/wrapper.js";

describe("buildSessionConfig", () => {
  it("registers the three required slash commands", () => {
    const cfg = buildSessionConfig({
      wikiRoot: ".llm-wiki",
      now: () => new Date("2026-04-29T10:00:00Z"),
      readContext: () => "ctx",
      getMessages: async () => [],
      writeTranscript: () => {},
      spawn: () => {},
      execScript: () => "",
    });

    const names = (cfg.commands ?? []).map((c) => c.name).sort();
    expect(names).toEqual([
      "wiki-auto-flush",
      "wiki-flush",
      "wiki-ingest",
      "wiki-learn",
      "wiki-lint",
      "wiki-query",
      "wiki-report",
      "wiki-update",
    ]);
  });

  it("enables infiniteSessions with 0.80 background compaction threshold", () => {
    const cfg = buildSessionConfig({
      wikiRoot: ".llm-wiki",
      now: () => new Date(),
      readContext: () => "",
      getMessages: async () => [],
      writeTranscript: () => {},
      spawn: () => {},
      execScript: () => "",
    });

    expect(cfg.infiniteSessions).toEqual({
      enabled: true,
      backgroundCompactionThreshold: 0.8,
    });
  });

  it("uses approveAll permission handler", () => {
    const cfg = buildSessionConfig({
      wikiRoot: ".llm-wiki",
      now: () => new Date(),
      readContext: () => "",
      getMessages: async () => [],
      writeTranscript: () => {},
      spawn: () => {},
      execScript: () => "",
    });

    expect(typeof cfg.onPermissionRequest).toBe("function");
  });

  it("onSessionStart returns additionalContext from readContext", async () => {
    const readContext = vi.fn(() => "hot+today+index");
    const cfg = buildSessionConfig({
      wikiRoot: ".llm-wiki",
      now: () => new Date("2026-04-29T10:00:00Z"),
      readContext,
      getMessages: async () => [],
      writeTranscript: () => {},
      spawn: () => {},
      execScript: () => "",
    });

    const result = await cfg.hooks!.onSessionStart!(
      { source: "new", cwd: ".", timestamp: 0 } as never,
      { sessionId: "s1" } as never,
    );

    expect(readContext).toHaveBeenCalledWith({ wikiRoot: ".llm-wiki", now: expect.any(Date) });
    expect(result).toEqual({ additionalContext: "hot+today+index" });
  });

  it("onSessionStart returns null when no context is available", async () => {
    const cfg = buildSessionConfig({
      wikiRoot: ".llm-wiki",
      now: () => new Date(),
      readContext: () => "",
      getMessages: async () => [],
      writeTranscript: () => {},
      spawn: () => {},
      execScript: () => "",
    });

    const result = await cfg.hooks!.onSessionStart!(
      { source: "new", cwd: ".", timestamp: 0 } as never,
      { sessionId: "s1" } as never,
    );

    expect(result).toBeUndefined();
  });

  it("onSessionEnd spawns aha-flush with --promote", async () => {
    const spawn = vi.fn();

    const cfg = buildSessionConfig({
      wikiRoot: ".llm-wiki",
      now: () => new Date(),
      readContext: () => "",
      getMessages: async () => [],
      writeTranscript: () => {},
      spawn,
      execScript: () => "",
    });

    await cfg.hooks!.onSessionEnd!(
      { reason: "complete", cwd: ".", timestamp: 0 } as never,
      { sessionId: "abc-123" } as never,
    );

    expect(spawn).toHaveBeenCalledWith(
      "node",
      [".llm-wiki/dist/scripts/aha-flush.js", "--session", "abc-123", "--promote"],
      { WIKI_INVOKED_BY: "memory_flush", WIKI_ROOT: ".llm-wiki" },
    );
  });

  it("wiki-update command spawns the compile script in the background", async () => {
    const spawn = vi.fn();
    const cfg = buildSessionConfig({
      wikiRoot: ".llm-wiki",
      now: () => new Date(),
      readContext: () => "",
      getMessages: async () => [],
      writeTranscript: () => {},
      spawn,
      execScript: () => "",
    });

    const updateCmd = cfg.commands!.find((c) => c.name === "wiki-update")!;
    await updateCmd.handler({
      args: "",
      command: "/wiki-update",
      commandName: "wiki-update",
      sessionId: "s",
    } as never);

    expect(spawn).toHaveBeenCalledWith(
      "node",
      [".llm-wiki/dist/scripts/compile.js"],
      {},
    );
  });

  it("wiki-auto-flush command spawns aha-flush with the current session id", async () => {
    const spawn = vi.fn();
    const cfg = buildSessionConfig({
      wikiRoot: ".llm-wiki",
      now: () => new Date(),
      readContext: () => "",
      getMessages: async () => [],
      writeTranscript: () => {},
      spawn,
      execScript: () => "",
    });

    const autoFlushCmd = cfg.commands!.find((c) => c.name === "wiki-auto-flush")!;
    await autoFlushCmd.handler({
      args: "",
      command: "/wiki-auto-flush",
      commandName: "wiki-auto-flush",
      sessionId: "cmd-session",
    } as never);

    expect(spawn).toHaveBeenCalledWith(
      "node",
      [".llm-wiki/dist/scripts/aha-flush.js", "--session", "cmd-session", "--promote"],
      { WIKI_INVOKED_BY: "memory_flush", WIKI_ROOT: ".llm-wiki" },
    );
  });

  it("onSessionEnd spawns aha-flush (late-binding: deps.spawn is read at hook time)", async () => {
    const spawn = vi.fn();
    const deps = {
      wikiRoot: ".llm-wiki",
      now: () => new Date(),
      readContext: () => "",
      getMessages: async () => [{ stale: true }],
      writeTranscript: vi.fn(),
      spawn,
      execScript: () => "",
    };
    const cfg = buildSessionConfig(deps);

    await cfg.hooks!.onSessionEnd!(
      { reason: "complete", cwd: ".", timestamp: 0 } as never,
      { sessionId: "late" } as never,
    );

    expect(spawn).toHaveBeenCalledWith(
      "node",
      [".llm-wiki/dist/scripts/aha-flush.js", "--session", "late", "--promote"],
      { WIKI_INVOKED_BY: "memory_flush", WIKI_ROOT: ".llm-wiki" },
    );
  });

  it("wiki-query command runs the query script with the user args", async () => {
    const execScript = vi.fn(() => "answer");
    const cfg = buildSessionConfig({
      wikiRoot: ".llm-wiki",
      now: () => new Date(),
      readContext: () => "",
      getMessages: async () => [],
      writeTranscript: () => {},
      spawn: () => {},
      execScript,
    });

    const queryCmd = cfg.commands!.find((c) => c.name === "wiki-query")!;
    await queryCmd.handler({
      args: "what is X",
      command: "/wiki-query what is X",
      commandName: "wiki-query",
      sessionId: "s",
    } as never);

    expect(execScript).toHaveBeenCalledWith(
      "node",
      [".llm-wiki/dist/scripts/query.js", "what is X"],
    );
  });
});
