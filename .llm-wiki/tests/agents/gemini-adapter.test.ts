import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AgentMemoryDB } from "../../src/agents/memory-db.js";
import {
  ingestGemini,
  geminiProjectHash,
  geminiChatsDir,
} from "../../src/agents/adapters/gemini-adapter.js";
import { hasSqlite } from "../../src/lib/utils/sqlite-loader.js";
import type { MemoryConfig } from "../../src/agents/types.js";

const SKIP = !hasSqlite();

const PROJECT_PATH = "/home/user/my-app";
const CONFIG: MemoryConfig = {
  project_id: "my-app",
  project_name: "My App",
  memory_db: ".llm-wiki/agents/memory.db",
  created_at: "2026-01-01",
  version: 1,
};

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function makeSessionFile(overrides: Partial<{
  sessionId: string;
  startTime: string;
  lastUpdated: string;
  messages: Array<{ type: string; message: string; timestamp?: string }>;
}> = {}): string {
  return JSON.stringify({
    sessionId: "sess-uuid-0001",
    startTime: "2026-03-15T10:00:00.000Z",
    lastUpdated: "2026-03-15T10:30:00.000Z",
    messages: [],
    ...overrides,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// geminiProjectHash
// ─────────────────────────────────────────────────────────────────────────────

describe("geminiProjectHash", () => {
  it("returns a 64-char hex string", () => {
    const hash = geminiProjectHash("/home/alice/myproject");
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]+$/);
  });

  it("same path always gives same hash", () => {
    expect(geminiProjectHash(PROJECT_PATH)).toBe(geminiProjectHash(PROJECT_PATH));
  });

  it("different paths give different hashes", () => {
    expect(geminiProjectHash("/path/a")).not.toBe(geminiProjectHash("/path/b"));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ingestGemini
// ─────────────────────────────────────────────────────────────────────────────

describe("ingestGemini", () => {
  let db: AgentMemoryDB;
  let tmpDir: string;
  let chatsDir: string;

  beforeEach(() => {
    if (SKIP) return;
    db = new AgentMemoryDB(":memory:");
    tmpDir = mkdtempSync(join(tmpdir(), "gemini-test-"));
    // Mirror the real directory structure:
    // $HOME/.gemini/tmp/<SHA256(PROJECT_PATH)>/chats/
    const hash = geminiProjectHash(PROJECT_PATH);
    chatsDir = join(tmpDir, ".gemini", "tmp", hash, "chats");
    mkdirSync(chatsDir, { recursive: true });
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

  // ── Basic paths ─────────────────────────────────────────────────────────

  it("returns zeros when chats dir does not exist", { skip: SKIP }, () => {
    const emptyHome = mkdtempSync(join(tmpdir(), "empty-"));
    const orig = process.env.HOME;
    process.env.HOME = emptyHome;
    try {
      const result = ingestGemini(db, CONFIG, PROJECT_PATH);
      expect(result.sessions_added).toBe(0);
      expect(result.events_added).toBe(0);
    } finally {
      process.env.HOME = orig;
      rmSync(emptyHome, { recursive: true, force: true });
    }
  });

  it("returns zeros on empty chats dir", { skip: SKIP }, () => {
    withHome(() => {
      const result = ingestGemini(db, CONFIG, PROJECT_PATH);
      expect(result.sessions_added).toBe(0);
    });
  });

  // ── Session ingestion ────────────────────────────────────────────────────

  it("ingests a session file and creates a session record", { skip: SKIP }, () => {
    writeFileSync(
      join(chatsDir, "session-2026-03-15T10-00-abc123.json"),
      makeSessionFile({ messages: [
        { type: "user", message: "implement JWT auth" },
        { type: "gemini", message: "Here is how to do it..." },
      ]}),
    );

    withHome(() => {
      const result = ingestGemini(db, CONFIG, PROJECT_PATH);
      expect(result.sessions_added).toBe(1);
      expect(result.events_added).toBe(2);
      expect(db.sessionExists("sess-uuid-0001")).toBe(true);
    });
  });

  it("maps user messages to user_message kind", { skip: SKIP }, () => {
    writeFileSync(
      join(chatsDir, "session-2026-03-15T10-00-aaa.json"),
      makeSessionFile({ messages: [
        { type: "user", message: "write unit tests" },
      ]}),
    );

    withHome(() => {
      ingestGemini(db, CONFIG, PROJECT_PATH);
      const events = db.eventsForSession("sess-uuid-0001");
      expect(events[0].kind).toBe("user_message");
      expect(events[0].role).toBe("user");
      expect(events[0].content).toBe("write unit tests");
    });
  });

  it("maps gemini messages to assistant_message kind", { skip: SKIP }, () => {
    writeFileSync(
      join(chatsDir, "session-2026-03-15T10-00-bbb.json"),
      makeSessionFile({ messages: [
        { type: "gemini", message: "Here is the implementation..." },
      ]}),
    );

    withHome(() => {
      ingestGemini(db, CONFIG, PROJECT_PATH);
      const events = db.eventsForSession("sess-uuid-0001");
      expect(events[0].kind).toBe("assistant_message");
      expect(events[0].role).toBe("assistant");
    });
  });

  it("skips info messages", { skip: SKIP }, () => {
    writeFileSync(
      join(chatsDir, "session-2026-03-15T10-00-ccc.json"),
      makeSessionFile({ messages: [
        { type: "info", message: "Session loaded from checkpoint" },
        { type: "user", message: "continue" },
      ]}),
    );

    withHome(() => {
      ingestGemini(db, CONFIG, PROJECT_PATH);
      const events = db.eventsForSession("sess-uuid-0001");
      expect(events).toHaveLength(1);
      expect(events[0].kind).toBe("user_message");
    });
  });

  it("reads timestamps from individual messages", { skip: SKIP }, () => {
    const msgTs = "2026-03-15T10:15:00.000Z";
    writeFileSync(
      join(chatsDir, "session-2026-03-15T10-00-ddd.json"),
      makeSessionFile({ messages: [
        { type: "user", message: "hello", timestamp: msgTs },
      ]}),
    );

    withHome(() => {
      ingestGemini(db, CONFIG, PROJECT_PATH);
      const events = db.eventsForSession("sess-uuid-0001");
      expect(events[0].ts).toBe(new Date(msgTs).getTime());
    });
  });

  it("uses sessionId from file as the session record id", { skip: SKIP }, () => {
    writeFileSync(
      join(chatsDir, "session-2026-03-15T10-00-eee.json"),
      makeSessionFile({ sessionId: "custom-session-id-xyz" }),
    );

    withHome(() => {
      ingestGemini(db, CONFIG, PROJECT_PATH);
      expect(db.sessionExists("custom-session-id-xyz")).toBe(true);
    });
  });

  it("falls back to filename as session id when sessionId absent", { skip: SKIP }, () => {
    const data = JSON.stringify({
      startTime: "2026-03-15T10:00:00.000Z",
      messages: [],
    });
    writeFileSync(join(chatsDir, "session-2026-03-15T10-00-fff.json"), data);

    withHome(() => {
      ingestGemini(db, CONFIG, PROJECT_PATH);
      expect(db.sessionExists("session-2026-03-15T10-00-fff")).toBe(true);
    });
  });

  it("sets first_prompt from first user message", { skip: SKIP }, () => {
    writeFileSync(
      join(chatsDir, "session-2026-03-15T10-00-ggg.json"),
      makeSessionFile({ messages: [
        { type: "user", message: "refactor the auth module" },
        { type: "gemini", message: "Sure!" },
      ]}),
    );

    withHome(() => {
      ingestGemini(db, CONFIG, PROJECT_PATH);
      const sessions = db.recentSessions(CONFIG.project_id, 1);
      expect(sessions[0].first_prompt).toBe("refactor the auth module");
    });
  });

  // ── Watermark / deduplication ────────────────────────────────────────────

  it("skips already-processed files on second run", { skip: SKIP }, () => {
    writeFileSync(
      join(chatsDir, "session-2026-03-15T10-00-hhh.json"),
      makeSessionFile({ sessionId: "sess-hhh" }),
    );

    withHome(() => {
      ingestGemini(db, CONFIG, PROJECT_PATH);
      const r2 = ingestGemini(db, CONFIG, PROJECT_PATH);
      expect(r2.sessions_added).toBe(0);
      expect(r2.skipped).toBe(1);
    });
  });

  it("processes only new files on incremental runs", { skip: SKIP }, () => {
    writeFileSync(
      join(chatsDir, "session-2026-03-15T10-00-old.json"),
      makeSessionFile({ sessionId: "sess-old" }),
    );

    withHome(() => {
      ingestGemini(db, CONFIG, PROJECT_PATH);

      // Add a newer session file
      writeFileSync(
        join(chatsDir, "session-2026-03-15T11-00-new.json"),
        makeSessionFile({ sessionId: "sess-new" }),
      );

      const r2 = ingestGemini(db, CONFIG, PROJECT_PATH);
      expect(r2.sessions_added).toBe(1);
      expect(r2.skipped).toBe(1);
      expect(db.sessionExists("sess-new")).toBe(true);
    });
  });

  it("ignores files not matching session-*.json pattern", { skip: SKIP }, () => {
    writeFileSync(join(chatsDir, "settings.json"), JSON.stringify({ version: 1 }));
    writeFileSync(join(chatsDir, "logs.json"), JSON.stringify({ entries: [] }));

    withHome(() => {
      const result = ingestGemini(db, CONFIG, PROJECT_PATH);
      expect(result.sessions_added).toBe(0);
    });
  });
});

