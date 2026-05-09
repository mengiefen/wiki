import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AgentMemoryDB } from "../../src/agents/memory-db.js";
import { ingestCopilot, copilotBufferDir } from "../../src/agents/adapters/copilot-adapter.js";
import { hasSqlite } from "../../src/lib/utils/sqlite-loader.js";
import type { MemoryConfig } from "../../src/agents/types.js";

const SKIP = !hasSqlite();

const CONFIG: MemoryConfig = {
  project_id: "copilot-proj",
  project_name: "Copilot Project",
  memory_db: ".llm-wiki/agents/memory.db",
  created_at: "2026-01-01",
  version: 1,
};

function promptEntry(prompt: string, ts = "2026-05-08T10:00:00.000Z"): string {
  return JSON.stringify({ kind: "prompt", pid: 1234, timestamp: ts, prompt });
}

function toolEntry(toolName: string, ts = "2026-05-08T10:01:00.000Z"): string {
  return JSON.stringify({ kind: "tool", pid: 1234, timestamp: ts, toolName, success: true, digest: `ran ${toolName}` });
}

describe("copilotBufferDir", () => {
  it("returns correct path relative to wikiRoot", () => {
    expect(copilotBufferDir("/home/user/proj/.llm-wiki")).toBe(
      "/home/user/proj/.llm-wiki/daily/.session-buffers",
    );
  });
});

describe("ingestCopilot", () => {
  let db: AgentMemoryDB;
  let tmpDir: string;
  let bufferDir: string;

  beforeEach(() => {
    if (SKIP) return;
    db = new AgentMemoryDB(":memory:");
    tmpDir = mkdtempSync(join(tmpdir(), "copilot-test-"));
    bufferDir = join(tmpDir, "daily", ".session-buffers");
    mkdirSync(bufferDir, { recursive: true });
  });

  afterEach(() => {
    if (SKIP) return;
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns zeros when buffer dir does not exist", { skip: SKIP }, () => {
    const emptyRoot = mkdtempSync(join(tmpdir(), "empty-"));
    try {
      const result = ingestCopilot(db, CONFIG, emptyRoot);
      expect(result.sessions_added).toBe(0);
      expect(result.events_added).toBe(0);
    } finally {
      rmSync(emptyRoot, { recursive: true, force: true });
    }
  });

  it("creates a session per buffer file", { skip: SKIP }, () => {
    writeFileSync(
      join(bufferDir, "session-abc123.jsonl"),
      promptEntry("Help me fix the bug"),
      "utf8",
    );

    const result = ingestCopilot(db, CONFIG, tmpDir);
    expect(result.sessions_added).toBe(1);
    expect(db.sessionExists("session-abc123")).toBe(true);
  });

  it("stores prompt as user_message event", { skip: SKIP }, () => {
    writeFileSync(
      join(bufferDir, "session-def456.jsonl"),
      promptEntry("Implement the auth flow"),
      "utf8",
    );

    ingestCopilot(db, CONFIG, tmpDir);
    const hits = db.searchFts("copilot-proj", "auth flow", 5);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].agent).toBe("copilot");
  });

  it("stores tool call as tool_call event", { skip: SKIP }, () => {
    writeFileSync(
      join(bufferDir, "session-ghi789.jsonl"),
      toolEntry("ReadFile"),
      "utf8",
    );

    const result = ingestCopilot(db, CONFIG, tmpDir);
    expect(result.events_added).toBe(1);
  });

  it("handles mixed prompt and tool entries in one file", { skip: SKIP }, () => {
    const lines = [
      promptEntry("Start building the API"),
      toolEntry("Edit"),
      toolEntry("Read"),
    ].join("\n");
    writeFileSync(join(bufferDir, "session-mixed.jsonl"), lines, "utf8");

    const result = ingestCopilot(db, CONFIG, tmpDir);
    expect(result.sessions_added).toBe(1);
    expect(result.events_added).toBe(3);
  });

  it("watermark prevents reprocessing on second run", { skip: SKIP }, () => {
    writeFileSync(
      join(bufferDir, "session-wm001.jsonl"),
      promptEntry("first prompt"),
      "utf8",
    );

    ingestCopilot(db, CONFIG, tmpDir);
    const r2 = ingestCopilot(db, CONFIG, tmpDir);
    expect(r2.sessions_added).toBe(0);
    expect(r2.skipped).toBeGreaterThan(0);
  });

  it("new files are picked up on second run", { skip: SKIP }, () => {
    writeFileSync(join(bufferDir, "session-a.jsonl"), promptEntry("first"), "utf8");
    ingestCopilot(db, CONFIG, tmpDir);

    writeFileSync(join(bufferDir, "session-b.jsonl"), promptEntry("second"), "utf8");
    const r2 = ingestCopilot(db, CONFIG, tmpDir);
    expect(r2.sessions_added).toBe(1);
    expect(r2.events_added).toBe(1);
  });
});
