import { describe, it, expect } from "vitest";
import { buildResumeSnapshot } from "../../src/lib/utils/session-snapshot.js";
import type { StoredEvent } from "../../src/lib/utils/session-snapshot.js";

// ── Helpers ───────────────────────────────────────────────

function ev(
  type: string,
  category: string,
  data: string,
  priority = 2,
): StoredEvent {
  return { type, category, data, priority };
}

// ── Tests ─────────────────────────────────────────────────

describe("buildResumeSnapshot", () => {
  it("returns minimal XML for empty events", () => {
    const xml = buildResumeSnapshot([]);
    expect(xml).toMatch(/^<session_resume events="0"/);
    expect(xml).toContain("</session_resume>");
  });

  it("includes event count in header", () => {
    const xml = buildResumeSnapshot([
      ev("article_write", "file", "knowledge/a.md"),
    ]);
    expect(xml).toContain('events="1"');
  });

  it("includes generated_at in header", () => {
    const xml = buildResumeSnapshot([]);
    expect(xml).toMatch(/generated_at="\d{4}-\d{2}-\d{2}T/);
  });

  it("includes compact_count=1 by default", () => {
    const xml = buildResumeSnapshot([]);
    expect(xml).toContain('compact_count="1"');
  });

  it("respects custom compactCount option", () => {
    const xml = buildResumeSnapshot([], { compactCount: 3 });
    expect(xml).toContain('compact_count="3"');
  });

  it("uses llm-wiki-query as default search tool", () => {
    const xml = buildResumeSnapshot([ev("article_write", "file", "x.md")]);
    expect(xml).toContain("llm-wiki-query");
  });

  it("respects custom searchTool option", () => {
    const xml = buildResumeSnapshot([ev("article_write", "file", "x.md")], {
      searchTool: "ctx_search",
    });
    expect(xml).toContain("ctx_search");
  });

  it("always includes how_to_search block when events are present", () => {
    const xml = buildResumeSnapshot([ev("article_write", "file", "x.md")]);
    expect(xml).toContain("<how_to_search>");
    expect(xml).toContain("Do NOT ask the user to re-explain");
  });

  // ── <files> section ────────────────────────────────────────

  it("<files> section appears for file category events", () => {
    const xml = buildResumeSnapshot([
      ev("article_write", "file", "knowledge/auth.md"),
    ]);
    expect(xml).toContain("<files");
    expect(xml).toContain("auth.md");
  });

  it("<files> section appears for article category events", () => {
    const xml = buildResumeSnapshot([
      ev("article_write", "article", "knowledge/auth.md"),
    ]);
    expect(xml).toContain("<files");
  });

  it("<files> section shows write op", () => {
    const xml = buildResumeSnapshot([
      ev("article_write", "file", "knowledge/auth.md"),
    ]);
    expect(xml).toContain("write×1");
  });

  it("<files> section counts multiple writes to same file", () => {
    // Dedup happens in DB, not snapshot — snapshot receives already-distinct events
    const xml = buildResumeSnapshot([
      ev("article_write", "file", "knowledge/auth.md"),
      ev("article_write", "file", "knowledge/auth.md"),
    ]);
    expect(xml).toContain("write×2");
  });

  it("<files> section shows error op for article_error", () => {
    const xml = buildResumeSnapshot([
      ev("article_error", "file", "knowledge/bad.md"),
    ]);
    expect(xml).toContain("error×1");
  });

  it("<files> section shows skip op for article_skip", () => {
    const xml = buildResumeSnapshot([
      ev("article_skip", "file", "knowledge/skipped.md"),
    ]);
    expect(xml).toContain("skip×1");
  });

  // ── <errors> section ──────────────────────────────────────

  it("<errors> section absent when no error events", () => {
    const xml = buildResumeSnapshot([ev("article_write", "file", "a.md")]);
    expect(xml).not.toContain("<errors");
  });

  it("<errors> section appears for error category events", () => {
    const xml = buildResumeSnapshot([
      ev("article_error", "error", "LLM timeout on auth.md"),
    ]);
    expect(xml).toContain("<errors");
    expect(xml).toContain("LLM timeout on auth.md");
  });

  it("<errors> section shows error count", () => {
    const xml = buildResumeSnapshot([
      ev("article_error", "error", "Error 1"),
      ev("article_error", "error", "Error 2"),
    ]);
    expect(xml).toContain('count="2"');
  });

  // ── <decisions> section ───────────────────────────────────

  it("<decisions> section absent when no decision events", () => {
    const xml = buildResumeSnapshot([ev("article_write", "file", "a.md")]);
    expect(xml).not.toContain("<decisions");
  });

  it("<decisions> section appears for decision events", () => {
    const xml = buildResumeSnapshot([
      ev("decision", "decision", "Use REST not GraphQL for the API layer"),
    ]);
    expect(xml).toContain("<decisions");
    expect(xml).toContain("Use REST not GraphQL");
  });

  it("<decisions> deduplicates identical decision data", () => {
    const xml = buildResumeSnapshot([
      ev("decision", "decision", "same decision"),
      ev("decision", "decision", "same decision"),
    ]);
    expect(xml).toContain('count="1"');
  });

  // ── <rules> section ───────────────────────────────────────

  it("<rules> section appears for rule events", () => {
    const xml = buildResumeSnapshot([
      ev("rule", "rule", "Always add JSDoc to public functions"),
    ]);
    expect(xml).toContain("<rules");
    expect(xml).toContain("Always add JSDoc");
  });

  it("<rules> deduplicates identical rule data", () => {
    const xml = buildResumeSnapshot([
      ev("rule", "rule", "same rule"),
      ev("rule", "rule", "same rule"),
    ]);
    expect(xml).toContain('count="1"');
  });

  // ── <task_state> section ──────────────────────────────────

  it("<task_state> absent when no task events", () => {
    const xml = buildResumeSnapshot([ev("article_write", "file", "a.md")]);
    expect(xml).not.toContain("<task_state");
  });

  it("<task_state> appears for compile category events", () => {
    const xml = buildResumeSnapshot([
      ev("compile_task", "compile", "Compile auth article"),
    ]);
    expect(xml).toContain("<task_state");
    expect(xml).toContain("[pending]");
    expect(xml).toContain("Compile auth article");
  });

  it("<task_state> appears for task category events", () => {
    const xml = buildResumeSnapshot([
      ev("compile_task", "task", "Write auth article"),
    ]);
    expect(xml).toContain("<task_state");
  });

  it("<task_state> marks tasks without updates as pending", () => {
    const xml = buildResumeSnapshot([
      ev("compile_task", "compile", "Compile rbac article"),
    ]);
    expect(xml).toContain("[pending] Compile rbac article");
  });

  // ── Full snapshot structure ───────────────────────────────

  it("all sections present in a realistic compile session snapshot", () => {
    const events: StoredEvent[] = [
      ev("article_write", "file", "knowledge/auth.md"),
      ev("article_write", "file", "knowledge/rbac.md"),
      ev("article_error", "error", "Timeout processing knowledge/billing.md"),
      ev("article_error", "file", "knowledge/billing.md"),
      ev("decision", "decision", "Split auth into auth-core and auth-oauth"),
      ev("rule", "rule", "Every article must include a Sources section"),
      ev("compile_task", "compile", "Compile billing article"),
    ];

    const xml = buildResumeSnapshot(events, {
      compactCount: 2,
      searchTool: "llm-wiki-query",
    });

    expect(xml).toContain("<session_resume");
    expect(xml).toContain('compact_count="2"');
    expect(xml).toContain("<files");
    expect(xml).toContain("<errors");
    expect(xml).toContain("<decisions");
    expect(xml).toContain("<rules");
    expect(xml).toContain("<task_state");
    expect(xml).toContain("</session_resume>");
    expect(xml).toContain("how_to_search");
  });

  it("XML does not contain unescaped < or & in data values", () => {
    const xml = buildResumeSnapshot([
      ev("decision", "decision", "Use <b>bold</b> & italics"),
    ]);
    // The data value should be XML-escaped
    expect(xml).not.toMatch(/<[^/a-z!?].*?>/); // no raw HTML-like tags in content
    expect(xml).toContain("&amp;");
  });
});
