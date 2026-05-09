import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  bumpToolCount,
  readToolCount,
  resetToolCount,
} from "../src/capture/watermark";

describe("watermark counter", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-wm-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("starts at 0 and bumps to 1, 2, 3", async () => {
    expect(await readToolCount(root, "s")).toBe(0);
    expect(await bumpToolCount(root, "s")).toBe(1);
    expect(await bumpToolCount(root, "s")).toBe(2);
    expect(await readToolCount(root, "s")).toBe(2);
  });

  it("isolates per session", async () => {
    await bumpToolCount(root, "a");
    await bumpToolCount(root, "a");
    await bumpToolCount(root, "b");
    expect(await readToolCount(root, "a")).toBe(2);
    expect(await readToolCount(root, "b")).toBe(1);
  });

  it("resets to 0 and removes the counter file", async () => {
    await bumpToolCount(root, "x");
    await resetToolCount(root, "x");
    expect(await readToolCount(root, "x")).toBe(0);
    expect(existsSync(join(root, "daily/.session-buffers/x.count"))).toBe(false);
  });

  it("rejects unsafe sessionIds", async () => {
    await expect(bumpToolCount(root, "../escape")).rejects.toThrow(/sessionId/i);
  });
});
