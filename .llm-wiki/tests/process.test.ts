import { describe, it, expect, vi } from "vitest";
import { spawnDetached } from "../src/lib/process";

describe("spawnDetached", () => {
  it("spawns a detached child and unreferences it", () => {
    const unref = vi.fn();
    const spawn = vi.fn(() => ({ unref }));

    spawnDetached("node", ["script.js"], { A: "1" }, spawn as never);

    expect(spawn).toHaveBeenCalledTimes(1);
    const [, , options] = spawn.mock.calls[0];
    expect(options.detached).toBe(true);
    expect(options.stdio).toBe("ignore");
    expect(options.env.A).toBe("1");
    expect(unref).toHaveBeenCalledTimes(1);
  });
});
