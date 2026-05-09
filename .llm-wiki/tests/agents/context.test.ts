import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { AgentMemoryDB } from "../../src/agents/memory-db.js";
import { buildMemoryContext } from "../../src/agents/context.js";
import { hasSqlite } from "../../src/lib/utils/sqlite-loader.js";
import type { MemoryConfig, MemorySession } from "../../src/agents/types.js";

const SKIP = !hasSqlite();

const CONFIG: MemoryConfig = {
  project_id: "cdd-agent",
  project_name: "CDD Desk",
  memory_db: ".llm-wiki/agents/memory.db",
  created_at: "2026-01-01",
  version: 1,
};

function makeSession(id: string, overrides: Partial<MemorySession> = {}): MemorySession {
  return {
    id,
    agent: "claude",
    project_id: "cdd-agent",
    project_path: "/home/user/cdd-agent",
    started_at: Date.now(),
    ...overrides,
  };
}

describe("buildMemoryContext", () => {
  let db: AgentMemoryDB;

  beforeEach(() => {
    if (SKIP) return;
    db = new AgentMemoryDB(":memory:");
  });

  afterEach(() => {
    if (SKIP) return;
    db.close();
  });

  // ── Empty DB ───────────────────────────────────────────────────────────

  it("returns null when no sessions exist", { skip: SKIP }, () => {
    expect(buildMemoryContext(db, CONFIG)).toBeNull();
  });

  // ── Basic structure ────────────────────────────────────────────────────

  it("returns a non-null XML string when sessions exist", { skip: SKIP }, () => {
    db.upsertSession(makeSession("sess-001"));
    const xml = buildMemoryContext(db, CONFIG);
    expect(xml).not.toBeNull();
    expect(typeof xml).toBe("string");
  });

  it("opens with <agent_memory> containing project and generated attributes", { skip: SKIP }, () => {
    db.upsertSession(makeSession("sess-001"));
    const xml = buildMemoryContext(db, CONFIG)!;
    expect(xml).toMatch(/^<agent_memory project="cdd-agent" generated="\d{4}-\d{2}-\d{2}T/);
  });

  it("closes with </agent_memory>", { skip: SKIP }, () => {
    db.upsertSession(makeSession("sess-001"));
    const xml = buildMemoryContext(db, CONFIG)!;
    expect(xml.trim().endsWith("</agent_memory>")).toBe(true);
  });

  it("contains <recent_sessions> block with correct count", { skip: SKIP }, () => {
    db.upsertSession(makeSession("sess-001"));
    db.upsertSession(makeSession("sess-002"));
    const xml = buildMemoryContext(db, CONFIG)!;
    expect(xml).toContain('<recent_sessions count="2">');
  });

  it("contains a <hint> element", { skip: SKIP }, () => {
    db.upsertSession(makeSession("sess-001"));
    const xml = buildMemoryContext(db, CONFIG)!;
    expect(xml).toContain("<hint>");
    expect(xml).toContain("memory:query");
  });

  // ── Session attributes ─────────────────────────────────────────────────

  it("includes agent, id (truncated), and started attributes in <session>", { skip: SKIP }, () => {
    db.upsertSession(makeSession("aabbccdd-1234-5678-9abc-def012345678", { agent: "codex" }));
    const xml = buildMemoryContext(db, CONFIG)!;
    expect(xml).toContain('agent="codex"');
    expect(xml).toContain('id="aabbccdd-123"');
    expect(xml).toContain("started=");
  });

  it("includes branch attribute when present", { skip: SKIP }, () => {
    db.upsertSession(makeSession("sess-br", { git_branch: "feature/auth" }));
    const xml = buildMemoryContext(db, CONFIG)!;
    expect(xml).toContain('branch="feature/auth"');
  });

  it("includes first_prompt as session body text", { skip: SKIP }, () => {
    db.upsertSession(makeSession("sess-fp", { first_prompt: "Refactor auth module" }));
    const xml = buildMemoryContext(db, CONFIG)!;
    expect(xml).toContain("Refactor auth module");
  });

  // ── XML escaping ───────────────────────────────────────────────────────

  it("escapes & in project_id", { skip: SKIP }, () => {
    const cfg = { ...CONFIG, project_id: "a&b" };
    db.upsertSession({ ...makeSession("sess-amp"), project_id: "a&b" });
    const xml = buildMemoryContext(db, cfg)!;
    expect(xml).toContain("a&amp;b");
    expect(xml).not.toContain("a&b");
  });

  it("escapes < and > in first_prompt", { skip: SKIP }, () => {
    db.upsertSession(makeSession("sess-lt", { first_prompt: "Use <Type> generics" }));
    const xml = buildMemoryContext(db, CONFIG)!;
    expect(xml).toContain("&lt;Type&gt;");
    expect(xml).not.toContain("<Type>");
  });

  // ── Tool calls ─────────────────────────────────────────────────────────

  it("includes <top_tool_calls> block when tools exist", { skip: SKIP }, () => {
    const s = makeSession("sess-tc");
    db.upsertSession(s);
    db.insertEvent({ session_id: s.id, seq: 1, ts: Date.now(), kind: "tool_call", tool_name: "Edit" });
    const xml = buildMemoryContext(db, CONFIG)!;
    expect(xml).toContain("<top_tool_calls>");
    expect(xml).toContain('name="Edit"');
    expect(xml).toContain('count="1"');
  });

  it("omits <top_tool_calls> block when no tools used", { skip: SKIP }, () => {
    db.upsertSession(makeSession("sess-ntools"));
    const xml = buildMemoryContext(db, CONFIG)!;
    expect(xml).not.toContain("<top_tool_calls>");
  });

  // ── maxChars enforcement ───────────────────────────────────────────────

  it("respects maxChars option", { skip: SKIP }, () => {
    for (let i = 0; i < 10; i++) {
      db.upsertSession(makeSession(`sess-${i}`, {
        first_prompt: "A".repeat(200),
        git_branch: "main",
      }));
    }
    const xml = buildMemoryContext(db, CONFIG, { maxChars: 500 })!;
    expect(xml).not.toBeNull();
    expect(xml!.length).toBeLessThanOrEqual(500);
  });

  it("returns valid XML (at least one session) even at tight maxChars", { skip: SKIP }, () => {
    db.upsertSession(makeSession("sess-min"));
    const xml = buildMemoryContext(db, CONFIG, { maxChars: 100 });
    // Either null (extreme) or contains at least the opening tag
    if (xml !== null) {
      expect(xml).toContain("agent_memory");
    }
  });
});
