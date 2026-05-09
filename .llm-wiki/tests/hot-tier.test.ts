import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdir, readFile, rm, utimes, writeFile, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { manageHotTier } from "../src/lint/hot-tier.js";

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "hot-tier-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

async function writeEntry(name: string, tier: "hot" | "warm", mtime: Date): Promise<string> {
  const dir = join(tmp, "knowledge", "concepts");
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${name}.md`);
  await writeFile(
    path,
    [
      "---",
      `title: ${name}`,
      "type: concept",
      "lifecycle: active",
      `tier: ${tier}`,
      "---",
      "",
      "Body.",
    ].join("\n"),
    "utf8",
  );
  await utimes(path, mtime, mtime);
  return path;
}

describe("manageHotTier", () => {
  it("returns zero when knowledge dir is absent", async () => {
    const result = await manageHotTier(tmp, { maxHot: 3 });
    expect(result).toEqual({ hotBefore: 0, demoted: [] });
  });

  it("keeps hot files unchanged when count is within maxHot", async () => {
    const p = await writeEntry("a", "hot", new Date("2026-05-01T00:00:00Z"));
    const result = await manageHotTier(tmp, { maxHot: 1 });
    expect(result.hotBefore).toBe(1);
    expect(result.demoted).toHaveLength(0);
    expect(await readFile(p, "utf8")).toMatch(/^tier: hot$/m);
  });

  it("demotes oldest hot files to warm", async () => {
    const oldest = await writeEntry("oldest", "hot", new Date("2026-05-01T00:00:00Z"));
    const middle = await writeEntry("middle", "hot", new Date("2026-05-02T00:00:00Z"));
    const newest = await writeEntry("newest", "hot", new Date("2026-05-03T00:00:00Z"));

    const result = await manageHotTier(tmp, { maxHot: 1 });

    expect(result.hotBefore).toBe(3);
    expect(result.demoted.map((p) => p.split("/").pop()).sort()).toEqual([
      "middle.md",
      "oldest.md",
    ]);
    expect(await readFile(oldest, "utf8")).toMatch(/^tier: warm$/m);
    expect(await readFile(middle, "utf8")).toMatch(/^tier: warm$/m);
    expect(await readFile(newest, "utf8")).toMatch(/^tier: hot$/m);
  });

  it("ignores warm files", async () => {
    const warm = await writeEntry("warm", "warm", new Date("2026-05-01T00:00:00Z"));
    const result = await manageHotTier(tmp, { maxHot: 0 });
    expect(result.hotBefore).toBe(0);
    expect(result.demoted).toHaveLength(0);
    expect(await readFile(warm, "utf8")).toMatch(/^tier: warm$/m);
  });

  it("rejects invalid maxHot values", async () => {
    await expect(manageHotTier(tmp, { maxHot: -1 })).rejects.toThrow(/maxHot/);
  });
});
