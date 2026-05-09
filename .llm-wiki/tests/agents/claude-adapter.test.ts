import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AgentMemoryDB } from "../../src/agents/memory-db.js";
import { ingestClaude, claudeProjectDir } from "../../src/agents/adapters/claude-adapter.js";
import { hasSqlite } from "../../src/lib/utils/sqlite-loader.js";
import type { MemoryConfig } from "../../src/agents/types.js";

const SKIP = !hasSqlite();

const CONFIG: MemoryConfig = {
  project_id: "test-project",
  project_name: "Test Project",
  memory_db: ".llm-wiki/agents/memory.db",
  created_at: "2026-01-01",
  version: 1,
};

function makeClaudeLine(type: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type,
    uuid: "uuid-001",
    sessionId: "sess-001",
    timestamp: "2026-05-08T18:00:00.000Z",
    cwd: "/home/user/test-project",
    gitBranch: "main",
    ...extra,
  });
}

describe("ingestClaude", () => {
  let db: AgentMemoryDB;
  let tmpDir: string;
  let projectDir: string;
  let projectPath: string;

  beforeEach(() => {
    if (SKIP) return;
    db = new AgentMemoryDB(":memory:");
    tmpDir = mkdtempSync(join(tmpdir(), "claude-test-"));
    projectPath = "/home/user/test-project";
    // Create the projects/<hash> structure inside tmpDir
    const hash = projectPath.replace(/\//g, "-");
    projectDir = join(tmpDir, ".claude", "projects", hash);
    mkdirSync(projectDir, { recursive: true });
  });

  afterEach(() => {
    if (SKIP) return;
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns zero counts when project dir does not exist", { skip: SKIP }, () => {
    const result = ingestClaude(db, CONFIG, "/nonexistent/project");
    expect(result.sessions_added).toBe(0);
    expect(result.events_added).toBe(0);
  });

  it("creates a session from the first user message line", { skip: SKIP }, () => {
    const jsonl = [
      makeClaudeLine("user", {
        message: { role: "user", content: [{ type: "text", text: "Hello" }] },
      }),
    ].join("\n");
    writeFileSync(join(projectDir, "session-001.jsonl"), jsonl, "utf8");

    // Patch claudeProjectDir by passing tmpDir-based path
    // We call ingestClaude directly with a spy approach: override home temporarily
    const origHome = process.env.HOME;
    process.env.HOME = tmpDir;
    try {
      const result = ingestClaude(db, CONFIG, projectPath);
      expect(result.sessions_added).toBe(1);
      expect(result.events_added).toBeGreaterThanOrEqual(1);
      expect(db.sessionExists("sess-001")).toBe(true);
    } finally {
      process.env.HOME = origHome;
    }
  });

  it("stores user_message event", { skip: SKIP }, () => {
    const jsonl = makeClaudeLine("user", {
      message: { role: "user", content: [{ type: "text", text: "Refactor auth module" }] },
    });
    writeFileSync(join(projectDir, "session-002.jsonl"), jsonl, "utf8");

    const origHome = process.env.HOME;
    process.env.HOME = tmpDir;
    try {
      ingestClaude(db, CONFIG, projectPath);
      const results = db.searchFts("test-project", "Refactor auth module", 5);
      expect(results.length).toBeGreaterThan(0);
    } finally {
      process.env.HOME = origHome;
    }
  });

  it("stores tool_call event from assistant tool_use block", { skip: SKIP }, () => {
    const jsonl = [
      makeClaudeLine("user", {
        message: { role: "user", content: [{ type: "text", text: "Edit app.ts" }] },
      }),
      makeClaudeLine("assistant", {
        message: {
          role: "assistant",
          content: [
            { type: "tool_use", id: "t1", name: "Edit", input: { file: "app.ts" } },
          ],
        },
      }),
    ].join("\n");
    writeFileSync(join(projectDir, "session-003.jsonl"), jsonl, "utf8");

    const origHome = process.env.HOME;
    process.env.HOME = tmpDir;
    try {
      const result = ingestClaude(db, CONFIG, projectPath);
      expect(result.events_added).toBeGreaterThanOrEqual(2);
      const toolResults = db.searchFts("test-project", "Edit", 10);
      expect(toolResults.length).toBeGreaterThan(0);
    } finally {
      process.env.HOME = origHome;
    }
  });

  it("skips already-processed files (watermark respected)", { skip: SKIP }, () => {
    const jsonl = makeClaudeLine("user", {
      message: { role: "user", content: [{ type: "text", text: "first message" }] },
    });
    writeFileSync(join(projectDir, "session-004.jsonl"), jsonl, "utf8");

    const origHome = process.env.HOME;
    process.env.HOME = tmpDir;
    try {
      ingestClaude(db, CONFIG, projectPath);
      const result2 = ingestClaude(db, CONFIG, projectPath);
      expect(result2.sessions_added).toBe(0);
      expect(result2.skipped).toBeGreaterThan(0);
    } finally {
      process.env.HOME = origHome;
    }
  });

  it("skips attachment and queue-operation lines", { skip: SKIP }, () => {
    const jsonl = [
      makeClaudeLine("attachment", { data: "some binary" }),
      makeClaudeLine("queue-operation", { op: "push" }),
      makeClaudeLine("user", {
        message: { role: "user", content: [{ type: "text", text: "Real message" }] },
      }),
    ].join("\n");
    writeFileSync(join(projectDir, "session-005.jsonl"), jsonl, "utf8");

    const origHome = process.env.HOME;
    process.env.HOME = tmpDir;
    try {
      const result = ingestClaude(db, CONFIG, projectPath);
      expect(result.events_added).toBe(1); // only the user message
    } finally {
      process.env.HOME = origHome;
    }
  });
});
