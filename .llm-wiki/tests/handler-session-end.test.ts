import { describe, it, expect, vi } from "vitest";
import { handle as sessionEnd } from "../src/hooks/handlers/session-end";

describe("handlers/session-end", () => {
  it("spawns a detached flush worker and returns null", async () => {
    const spawn = vi.fn();
    const out = await sessionEnd(
      { timestamp: 1, cwd: "/x", sessionId: "abc", reason: "complete" },
      { wikiRoot: "/wiki", now: new Date(), spawn },
    );
    expect(out).toBeNull();
    expect(spawn).toHaveBeenCalledOnce();
    const [cmd, args, env] = spawn.mock.calls[0];
    expect(cmd).toBe("node");
    expect(args).toContain("--session");
    expect(args).toContain("abc");
    expect(args).toContain("--promote");
    expect(args[0]).toMatch(/dist\/scripts\/aha-flush\.js$/);
    expect(env.WIKI_INVOKED_BY).toBe("memory_flush");
    expect(env.WIKI_ROOT).toBe("/wiki");
  });

  it("falls back to 'unknown' when sessionId missing", async () => {
    const spawn = vi.fn();
    await sessionEnd(
      { timestamp: 1, cwd: "/x", reason: "abort" },
      { wikiRoot: "/wiki", now: new Date(), spawn },
    );
    const [, args] = spawn.mock.calls[0];
    expect(args).toContain("unknown");
  });
});
