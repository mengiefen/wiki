import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle as sessionStart, loadMemoryConfig } from "../src/hooks/handlers/session-start";
import type { SessionStartInput } from "../src/lib/hook-events";
import { hasSqlite } from "../src/lib/utils/sqlite-loader";
import { AgentMemoryDB } from "../src/agents/memory-db";

const SKIP_MEM = !hasSqlite();

function ctx(root: string) {
  return { wikiRoot: root, now: new Date("2026-05-01T10:00:00Z") };
}

const baseInput: SessionStartInput = {
  timestamp: 1_700_000_000_000,
  cwd: "/tmp",
  source: "new",
};

describe("handlers/session-start", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-ss-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("returns null when no context files exist", async () => {
    const out = await sessionStart(baseInput, ctx(root));
    expect(out).toBeNull();
  });

  it("returns additionalContext joined by --- when files exist", async () => {
    mkdirSync(join(root, "knowledge"), { recursive: true });
    mkdirSync(join(root, "daily"), { recursive: true });
    writeFileSync(join(root, "knowledge/hot.md"), "HOT");
    writeFileSync(join(root, "daily/2026-05-01.md"), "DAILY");
    writeFileSync(join(root, "knowledge/index.md"), "INDEX");

    const out = await sessionStart(baseInput, ctx(root));
    expect(out).not.toBeNull();
    expect(out!.additionalContext).toBe("HOT\n---\nDAILY\n---\nINDEX");
  });

  it("skips missing files gracefully", async () => {
    mkdirSync(join(root, "knowledge"), { recursive: true });
    writeFileSync(join(root, "knowledge/hot.md"), "HOT");

    const out = await sessionStart(baseInput, ctx(root));
    expect(out!.additionalContext).toBe("HOT");
  });

  it("truncates oversized hot.md to HOT_LIMIT", async () => {
    mkdirSync(join(root, "knowledge"), { recursive: true });
    writeFileSync(join(root, "knowledge/hot.md"), "x".repeat(10_000));
    const out = await sessionStart(baseInput, ctx(root));
    expect(out!.additionalContext.length).toBe(5_000);
  });
});

// ── loadMemoryConfig ───────────────────────────────────────────────────────────

describe("loadMemoryConfig", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "wiki-mc-"));
    return () => rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns null when no .harness file is present", () => {
    expect(loadMemoryConfig(tmpDir)).toBeNull();
  });

  it("finds .harness in startDir", () => {
    const config = {
      project_id: "my-proj",
      project_name: "My Project",
      memory_db: ".llm-wiki/agents/memory.db",
      created_at: "2026-01-01",
      version: 1,
    };
    writeFileSync(join(tmpDir, ".harness"), JSON.stringify(config));
    const result = loadMemoryConfig(tmpDir);
    expect(result).not.toBeNull();
    expect(result!.config.project_id).toBe("my-proj");
    expect(result!.projectRoot).toBe(tmpDir);
  });
});

// ── Agent Memory injection ─────────────────────────────────────────────────────

describe("handlers/session-start — agent memory injection", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "wiki-ami-"));
    return () => rmSync(root, { recursive: true, force: true });
  });

  it("prepends <agent_memory> XML when DB has sessions", { skip: SKIP_MEM }, async () => {
    // Write .harness
    const dbRelPath = ".llm-wiki/agents/memory.db";
    const harnessConfig = {
      project_id: "test-proj",
      project_name: "Test Project",
      memory_db: dbRelPath,
      created_at: "2026-01-01",
      version: 1,
    };
    writeFileSync(join(root, ".harness"), JSON.stringify(harnessConfig));

    // Create DB with a session
    mkdirSync(join(root, ".llm-wiki", "agents"), { recursive: true });
    const dbPath = join(root, ".llm-wiki", "agents", "memory.db");
    const db = new AgentMemoryDB(dbPath);
    db.upsertSession({
      id: "sess-inject-001",
      agent: "claude",
      project_id: "test-proj",
      project_path: root,
      started_at: Date.now(),
      first_prompt: "Build the auth module",
    });
    db.close();

    const out = await sessionStart(baseInput, { wikiRoot: root, now: new Date("2026-05-01T10:00:00Z") });
    expect(out).not.toBeNull();
    expect(out!.additionalContext).toContain("<agent_memory");
    expect(out!.additionalContext).toContain("test-proj");
  });

  it("proceeds without XML when DB file is absent (no error)", async () => {
    // .harness exists but memory.db doesn't exist
    const harnessConfig = {
      project_id: "ghost-proj",
      project_name: "Ghost Project",
      memory_db: ".llm-wiki/agents/memory.db",
      created_at: "2026-01-01",
      version: 1,
    };
    writeFileSync(join(root, ".harness"), JSON.stringify(harnessConfig));

    // No DB file, no wiki files either — should return null gracefully
    const out = await sessionStart(baseInput, { wikiRoot: root, now: new Date("2026-05-01T10:00:00Z") });
    expect(out).toBeNull();
  });

  it("XML is first part when both wiki and memory exist", { skip: SKIP_MEM }, async () => {
    const dbRelPath = ".llm-wiki/agents/memory.db";
    const harnessConfig = {
      project_id: "combo-proj",
      project_name: "Combo Project",
      memory_db: dbRelPath,
      created_at: "2026-01-01",
      version: 1,
    };
    writeFileSync(join(root, ".harness"), JSON.stringify(harnessConfig));

    mkdirSync(join(root, ".llm-wiki", "agents"), { recursive: true });
    mkdirSync(join(root, "knowledge"), { recursive: true });
    const dbPath = join(root, ".llm-wiki", "agents", "memory.db");
    const db = new AgentMemoryDB(dbPath);
    db.upsertSession({
      id: "sess-combo-001",
      agent: "copilot",
      project_id: "combo-proj",
      project_path: root,
      started_at: Date.now(),
    });
    db.close();

    writeFileSync(join(root, "knowledge", "hot.md"), "HOT_CONTENT");

    const out = await sessionStart(baseInput, { wikiRoot: root, now: new Date("2026-05-01T10:00:00Z") });
    expect(out).not.toBeNull();
    const parts = out!.additionalContext.split("\n---\n");
    expect(parts[0]).toContain("<agent_memory");
    expect(parts[1]).toBe("HOT_CONTENT");
  });
});
