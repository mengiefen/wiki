import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AgentMemoryDB } from "../../src/agents/memory-db.js";
import { ingestCodex, collectJsonlFiles } from "../../src/agents/adapters/codex-adapter.js";
import { hasSqlite } from "../../src/lib/utils/sqlite-loader.js";
import type { MemoryConfig } from "../../src/agents/types.js";

const SKIP = !hasSqlite();

const CONFIG: MemoryConfig = {
  project_id: "my-app",
  project_name: "My App",
  memory_db: ".llm-wiki/agents/memory.db",
  created_at: "2026-01-01",
  version: 1,
};
const PROJECT_PATH = "/home/user/my-app";

function line(type: string, payload: Record<string, unknown>): string {
  return JSON.stringify({ timestamp: "2026-05-08T10:00:00Z", type, payload });
}

describe("collectJsonlFiles", () => {
  it("returns empty array when directory does not exist", () => {
    expect(collectJsonlFiles("/nonexistent/path")).toEqual([]);
  });

  it("collects .jsonl files recursively", () => {
    const dir = mkdtempSync(join(tmpdir(), "codex-walk-"));
    try {
      mkdirSync(join(dir, "2026", "05", "08"), { recursive: true });
      writeFileSync(join(dir, "2026", "05", "08", "rollout-1.jsonl"), "", "utf8");
      writeFileSync(join(dir, "2026", "05", "08", "rollout-2.jsonl"), "", "utf8");
      const files = collectJsonlFiles(dir);
      expect(files).toHaveLength(2);
      expect(files.every((f) => f.endsWith(".jsonl"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("ingestCodex", () => {
  let db: AgentMemoryDB;
  let tmpDir: string;
  let sessionsDir: string;

  beforeEach(() => {
    if (SKIP) return;
    db = new AgentMemoryDB(":memory:");
    tmpDir = mkdtempSync(join(tmpdir(), "codex-test-"));
    sessionsDir = join(tmpDir, ".codex", "sessions", "2026", "05", "08");
    mkdirSync(sessionsDir, { recursive: true });
  });

  afterEach(() => {
    if (SKIP) return;
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  function withHome(fn: () => void): void {
    const orig = process.env.HOME;
    process.env.HOME = tmpDir;
    try { fn(); } finally { process.env.HOME = orig; }
  }

  it("returns zeros when sessions dir does not exist", { skip: SKIP }, () => {
    withHome(() => {
      // Create empty home (no .codex dir)
      const emptyHome = mkdtempSync(join(tmpdir(), "empty-"));
      const origHome = process.env.HOME;
      process.env.HOME = emptyHome;
      try {
        const result = ingestCodex(db, CONFIG, PROJECT_PATH);
        expect(result.sessions_added).toBe(0);
      } finally {
        process.env.HOME = origHome;
        rmSync(emptyHome, { recursive: true, force: true });
      }
    });
  });

  it("creates a session from session_meta and filters by cwd", { skip: SKIP }, () => {
    const jsonl = [
      line("session_meta", { id: "sess-c1", cwd: PROJECT_PATH, model_provider: "gpt-4o" }),
      line("event_msg", { type: "user_message", message: "Fix the auth bug" }),
    ].join("\n");
    writeFileSync(join(sessionsDir, "rollout-001.jsonl"), jsonl, "utf8");

    withHome(() => {
      const result = ingestCodex(db, CONFIG, PROJECT_PATH);
      expect(result.sessions_added).toBe(1);
      expect(result.events_added).toBeGreaterThanOrEqual(1);
      expect(db.sessionExists("sess-c1")).toBe(true);
    });
  });

  it("skips file when cwd does not match project path", { skip: SKIP }, () => {
    const jsonl = line("session_meta", { id: "sess-c2", cwd: "/other/project" });
    writeFileSync(join(sessionsDir, "rollout-002.jsonl"), jsonl, "utf8");

    withHome(() => {
      const result = ingestCodex(db, CONFIG, PROJECT_PATH);
      expect(result.sessions_added).toBe(0);
      expect(db.sessionExists("sess-c2")).toBe(false);
    });
  });

  it("stores all relevant event types", { skip: SKIP }, () => {
    const jsonl = [
      line("session_meta", { id: "sess-c3", cwd: PROJECT_PATH }),
      // Real format: payload.type is the subtype; user/agent messages use payload.message
      line("event_msg", { type: "user_message", message: "user text" }),
      line("event_msg", { type: "agent_message", message: "assistant response" }),
      line("event_msg", { type: "agent_reasoning", text: "I think we should..." }),
      line("response_item", { type: "function_call", name: "Read", arguments: '{"file":"x.ts"}' }),
      line("response_item", { type: "function_call_output", output: "file contents" }),
    ].join("\n");
    writeFileSync(join(sessionsDir, "rollout-003.jsonl"), jsonl, "utf8");

    withHome(() => {
      const result = ingestCodex(db, CONFIG, PROJECT_PATH);
      expect(result.events_added).toBe(5);
    });
  });

  it("watermark prevents reprocessing on second run", { skip: SKIP }, () => {
    const jsonl = line("session_meta", { id: "sess-c4", cwd: PROJECT_PATH });
    writeFileSync(join(sessionsDir, "rollout-004.jsonl"), jsonl, "utf8");

    withHome(() => {
      ingestCodex(db, CONFIG, PROJECT_PATH);
      const r2 = ingestCodex(db, CONFIG, PROJECT_PATH);
      expect(r2.sessions_added).toBe(0);
      expect(r2.skipped).toBeGreaterThan(0);
    });
  });
});
