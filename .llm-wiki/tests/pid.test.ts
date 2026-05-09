import { describe, it, expect } from "vitest";
import { mintPid } from "../src/capture/pid";

describe("mintPid", () => {
  it("returns a 12-char lowercase hex string", () => {
    const pid = mintPid("session-abc", 1_700_000_000_000);
    expect(pid).toMatch(/^[0-9a-f]{12}$/);
  });

  it("is deterministic for the same inputs", () => {
    const a = mintPid("s1", 42);
    const b = mintPid("s1", 42);
    expect(a).toBe(b);
  });

  it("differs across sessionIds", () => {
    expect(mintPid("s1", 42)).not.toBe(mintPid("s2", 42));
  });

  it("differs across timestamps", () => {
    expect(mintPid("s1", 42)).not.toBe(mintPid("s1", 43));
  });
});
