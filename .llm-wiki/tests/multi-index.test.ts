import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  queryWithFallback,
  isLikelyHit,
  NOT_FOUND_MESSAGE,
} from "../src/lib/multi-index.js";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

let local: string;
let root: string;

beforeEach(async () => {
  local = await mkdtemp(join(tmpdir(), "multi-local-"));
  root  = await mkdtemp(join(tmpdir(), "multi-root-"));
});

afterEach(async () => {
  await rm(local, { recursive: true, force: true });
  await rm(root,  { recursive: true, force: true });
});

/** Write a knowledge/index.md so runQuery doesn't short-circuit. */
async function writeIndex(wikiRoot: string, body = "# Index\n"): Promise<void> {
  await mkdir(join(wikiRoot, "knowledge"), { recursive: true });
  await writeFile(join(wikiRoot, "knowledge", "index.md"), body, "utf8");
}

// Sentinel strings that make test behaviour explicit and unambiguous.
const LOCAL_ANSWER = "Local answer about ports-first-design.";
const ROOT_ANSWER  = "Root answer about frozen-dataclass.";

// An injected isHit that treats anything ending with "HIT" as a hit.
const sentinelHit = (a: string) => a.endsWith("HIT") || a === LOCAL_ANSWER || a === ROOT_ANSWER;

// ---------------------------------------------------------------------------
// isLikelyHit — exported heuristic
// ---------------------------------------------------------------------------

describe("isLikelyHit", () => {
  it('returns false for "Knowledge index not found"', () => {
    expect(isLikelyHit("Knowledge index not found — run `npm run wiki:compile` first.")).toBe(false);
  });

  it('returns false when answer contains "does not cover"', () => {
    expect(isLikelyHit("The index does not cover this topic.")).toBe(false);
  });

  it('returns false when answer contains "not found" (case-insensitive)', () => {
    expect(isLikelyHit("The requested concept was Not Found in the index.")).toBe(false);
  });

  it('returns false when answer contains "cannot find"', () => {
    expect(isLikelyHit("I cannot find any relevant articles.")).toBe(false);
  });

  it('returns false when answer contains "no relevant"', () => {
    expect(isLikelyHit("There are no relevant entries for this query.")).toBe(false);
  });

  it("returns true for a substantive answer", () => {
    expect(isLikelyHit("Ports-first design separates domain logic from I/O adapters.")).toBe(true);
  });

  it("returns true for an answer with a wikilink citation", () => {
    expect(isLikelyHit("See [[ports-first-design]] for the canonical definition.")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// queryWithFallback — local hit
// ---------------------------------------------------------------------------

describe("queryWithFallback > local hit", () => {
  it("returns tier 'local' when the local query is a hit", async () => {
    await writeIndex(local);
    const result = await queryWithFallback({
      question: "ports first design",
      localWikiRoot: local,
      treasureRoot: root,
      runPrompt: async () => LOCAL_ANSWER,
      isHit: sentinelHit,
    });
    expect(result.tier).toBe("local");
  });

  it("formatted output starts with '[local]'", async () => {
    await writeIndex(local);
    const result = await queryWithFallback({
      question: "ports first design",
      localWikiRoot: local,
      treasureRoot: root,
      runPrompt: async () => LOCAL_ANSWER,
      isHit: sentinelHit,
    });
    expect(result.formatted).toMatch(/^\[local\]/);
  });

  it("formatted output contains the answer text", async () => {
    await writeIndex(local);
    const result = await queryWithFallback({
      question: "ports first design",
      localWikiRoot: local,
      treasureRoot: root,
      runPrompt: async () => LOCAL_ANSWER,
      isHit: sentinelHit,
    });
    expect(result.formatted).toContain(LOCAL_ANSWER);
  });

  it("answer field equals the raw LLM response", async () => {
    await writeIndex(local);
    const result = await queryWithFallback({
      question: "anything",
      localWikiRoot: local,
      treasureRoot: root,
      runPrompt: async () => LOCAL_ANSWER,
      isHit: sentinelHit,
    });
    expect(result.answer).toBe(LOCAL_ANSWER);
  });

  it("does NOT call runPrompt a second time (root never queried)", async () => {
    await writeIndex(local);
    const runPrompt = vi.fn().mockResolvedValue(LOCAL_ANSWER);
    await queryWithFallback({
      question: "anything",
      localWikiRoot: local,
      treasureRoot: root,
      runPrompt,
      isHit: sentinelHit,
    });
    expect(runPrompt).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// queryWithFallback — local miss → root hit
// ---------------------------------------------------------------------------

describe("queryWithFallback > local miss → root hit", () => {
  it("returns tier 'root' when local misses and root hits", async () => {
    await writeIndex(local);
    await writeIndex(root);
    // First call (local) → miss, second call (root) → hit
    const runPrompt = vi.fn()
      .mockResolvedValueOnce("NOT_COVERED_MISS")
      .mockResolvedValueOnce(ROOT_ANSWER);
    const result = await queryWithFallback({
      question: "frozen dataclass",
      localWikiRoot: local,
      treasureRoot: root,
      runPrompt,
      isHit: sentinelHit,
    });
    expect(result.tier).toBe("root");
  });

  it("formatted output starts with '[root]'", async () => {
    await writeIndex(local);
    await writeIndex(root);
    const runPrompt = vi.fn()
      .mockResolvedValueOnce("MISS")
      .mockResolvedValueOnce(ROOT_ANSWER);
    const result = await queryWithFallback({
      question: "frozen dataclass",
      localWikiRoot: local,
      treasureRoot: root,
      runPrompt,
      isHit: sentinelHit,
    });
    expect(result.formatted).toMatch(/^\[root\]/);
  });

  it("formatted output contains the root answer text", async () => {
    await writeIndex(local);
    await writeIndex(root);
    const runPrompt = vi.fn()
      .mockResolvedValueOnce("MISS")
      .mockResolvedValueOnce(ROOT_ANSWER);
    const result = await queryWithFallback({
      question: "frozen dataclass",
      localWikiRoot: local,
      treasureRoot: root,
      runPrompt,
      isHit: sentinelHit,
    });
    expect(result.formatted).toContain(ROOT_ANSWER);
  });

  it("runPrompt is called exactly twice (local + root)", async () => {
    await writeIndex(local);
    await writeIndex(root);
    const runPrompt = vi.fn()
      .mockResolvedValueOnce("MISS")
      .mockResolvedValueOnce(ROOT_ANSWER);
    await queryWithFallback({
      question: "frozen dataclass",
      localWikiRoot: local,
      treasureRoot: root,
      runPrompt,
      isHit: sentinelHit,
    });
    expect(runPrompt).toHaveBeenCalledTimes(2);
  });

  it("falls back to root when local index file is absent", async () => {
    // local has NO index.md → runQuery returns "Knowledge index not found"
    await writeIndex(root);
    const runPrompt = vi.fn().mockResolvedValue(ROOT_ANSWER);
    const result = await queryWithFallback({
      question: "anything",
      localWikiRoot: local,
      treasureRoot: root,
      runPrompt,
      // use default isHit so "Knowledge index not found" is treated as a miss
    });
    expect(result.tier).toBe("root");
    expect(result.formatted).toMatch(/^\[root\]/);
  });
});

// ---------------------------------------------------------------------------
// queryWithFallback — rootFallback disabled
// ---------------------------------------------------------------------------

describe("queryWithFallback > rootFallback: false", () => {
  it("returns local tier even when local misses", async () => {
    await writeIndex(local);
    const result = await queryWithFallback({
      question: "anything",
      localWikiRoot: local,
      treasureRoot: root,
      rootFallback: false,
      runPrompt: async () => "MISS",
      isHit: sentinelHit,
    });
    expect(result.tier).toBe("local");
  });

  it("never queries root when rootFallback is false", async () => {
    await writeIndex(local);
    await writeIndex(root);
    const runPrompt = vi.fn().mockResolvedValue("MISS");
    await queryWithFallback({
      question: "anything",
      localWikiRoot: local,
      treasureRoot: root,
      rootFallback: false,
      runPrompt,
      isHit: sentinelHit,
    });
    expect(runPrompt).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// queryWithFallback — both miss
// ---------------------------------------------------------------------------

describe("queryWithFallback > both miss", () => {
  it("returns tier 'none'", async () => {
    await writeIndex(local);
    await writeIndex(root);
    const result = await queryWithFallback({
      question: "xyzzy nonsense",
      localWikiRoot: local,
      treasureRoot: root,
      runPrompt: async () => "MISS",
      isHit: sentinelHit,
    });
    expect(result.tier).toBe("none");
  });

  it("formatted equals NOT_FOUND_MESSAGE", async () => {
    await writeIndex(local);
    await writeIndex(root);
    const result = await queryWithFallback({
      question: "xyzzy nonsense",
      localWikiRoot: local,
      treasureRoot: root,
      runPrompt: async () => "MISS",
      isHit: sentinelHit,
    });
    expect(result.formatted).toBe(NOT_FOUND_MESSAGE);
  });

  it("answer field is the empty string on 'none' tier", async () => {
    await writeIndex(local);
    await writeIndex(root);
    const result = await queryWithFallback({
      question: "xyzzy nonsense",
      localWikiRoot: local,
      treasureRoot: root,
      runPrompt: async () => "MISS",
      isHit: sentinelHit,
    });
    expect(result.answer).toBe("");
  });

  it("NOT_FOUND_MESSAGE contains 'local' and 'root'", () => {
    expect(NOT_FOUND_MESSAGE).toContain("local");
    expect(NOT_FOUND_MESSAGE).toContain("root");
  });
});

// ---------------------------------------------------------------------------
// queryWithFallback — root index absent (root miss by index-not-found)
// ---------------------------------------------------------------------------

describe("queryWithFallback > root index absent", () => {
  it("returns tier 'none' when both indexes are missing", async () => {
    // neither local nor root have knowledge/index.md
    const result = await queryWithFallback({
      question: "anything",
      localWikiRoot: local,
      treasureRoot: root,
    });
    expect(result.tier).toBe("none");
  });
});
