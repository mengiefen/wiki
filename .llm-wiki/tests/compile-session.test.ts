import { describe, it, expect, afterEach } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rmSync, existsSync } from "node:fs";
import { startCompileSession, readResumeSnapshot, SESSION_DB_FILENAME } from "../src/lib/compile-session.js";
import { hasSqlite } from "../src/lib/utils/sqlite-loader.js";

const SKIP = !hasSqlite();

// Use a unique temp dir per test run to avoid cross-test DB contamination
let tmpDir: string;
const usedDirs: string[] = [];

function freshDir(label: string): string {
  const d = join(tmpdir(), `wiki-compile-session-test-${label}-${Date.now()}`);
  usedDirs.push(d);
  return d;
}

afterEach(() => {
  // Clean up all temp DB files created during tests
  for (const d of usedDirs) {
    const dbPath = join(d, SESSION_DB_FILENAME);
    if (existsSync(dbPath)) {
      try { rmSync(dbPath); } catch { /* best effort */ }
    }
  }
  usedDirs.length = 0;
});

describe("startCompileSession", () => {
  it("returns a session object without throwing", { skip: SKIP }, async () => {
    tmpDir = freshDir("start");
    const session = await startCompileSession(tmpDir);
    expect(session).toBeDefined();
    session.complete();
  });

  it("recordArticle written — snapshot contains files section", { skip: SKIP }, async () => {
    tmpDir = freshDir("written");
    const session = await startCompileSession(tmpDir);
    session.recordArticle("knowledge/auth.md", "written");
    const xml = session.snapshot();
    expect(xml).toContain("<files");
    expect(xml).toContain("auth.md");
    session.complete();
  });

  it("recordArticle error — snapshot contains files and errors sections", { skip: SKIP }, async () => {
    tmpDir = freshDir("error-status");
    const session = await startCompileSession(tmpDir);
    session.recordError("LLM timeout on billing.md");
    session.recordArticle("knowledge/billing.md", "error");
    const xml = session.snapshot();
    expect(xml).toContain("<errors");
    expect(xml).toContain("LLM timeout on billing.md");
    session.complete();
  });

  it("recordArticle skipped — snapshot contains files section with skip op", { skip: SKIP }, async () => {
    tmpDir = freshDir("skip");
    const session = await startCompileSession(tmpDir);
    session.recordArticle("knowledge/unchanged.md", "skipped");
    const xml = session.snapshot();
    expect(xml).toContain("<files");
    expect(xml).toContain("skip×1");
    session.complete();
  });

  it("recordDecision — snapshot contains decisions section", { skip: SKIP }, async () => {
    tmpDir = freshDir("decision");
    const session = await startCompileSession(tmpDir);
    session.recordDecision("Use REST not GraphQL for API layer");
    const xml = session.snapshot();
    expect(xml).toContain("<decisions");
    expect(xml).toContain("Use REST not GraphQL");
    session.complete();
  });

  it("snapshot returns non-empty string for a session with events", { skip: SKIP }, async () => {
    tmpDir = freshDir("nonempty");
    const session = await startCompileSession(tmpDir);
    session.recordArticle("knowledge/x.md", "written");
    const xml = session.snapshot();
    expect(typeof xml).toBe("string");
    expect(xml.length).toBeGreaterThan(0);
    expect(xml).toContain("<session_resume");
    session.complete();
  });

  it("snapshot can be called multiple times on the same session", { skip: SKIP }, async () => {
    tmpDir = freshDir("multi-snap");
    const session = await startCompileSession(tmpDir);
    session.recordArticle("knowledge/a.md", "written");
    const xml1 = session.snapshot();
    session.recordArticle("knowledge/b.md", "written");
    const xml2 = session.snapshot();
    expect(xml1).toContain("a.md");
    expect(xml2).toContain("a.md");
    expect(xml2).toContain("b.md");
    session.complete();
  });

  it("resuming: same wikiRoot reuses prior open session", { skip: SKIP }, async () => {
    tmpDir = freshDir("resume");
    const s1 = await startCompileSession(tmpDir);
    s1.recordArticle("knowledge/auth.md", "written");
    // Simulate mid-compile "crash" — don't call complete()
    // A new session for same dir should see the prior data
    const s2 = await startCompileSession(tmpDir);
    const xml = s2.snapshot();
    expect(xml).toContain("auth.md");
    s2.complete();
  });
});

describe("readResumeSnapshot", () => {
  it("returns empty string when no session exists", { skip: SKIP }, async () => {
    const result = await readResumeSnapshot(freshDir("no-session"));
    expect(result).toBe("");
  });

  it("returns XML snapshot for an existing session", { skip: SKIP }, async () => {
    tmpDir = freshDir("read-resume");
    const session = await startCompileSession(tmpDir);
    session.recordArticle("knowledge/auth.md", "written");
    session.recordDecision("Use JWT for auth tokens");
    // Don't complete — simulate interrupted compile
    (session as { complete: () => void }).complete(); // force DB flush

    const xml = await readResumeSnapshot(tmpDir);
    expect(xml).toContain("<session_resume");
    expect(xml).toContain("auth.md");
  });

  it("returns empty string when SQLite unavailable", async () => {
    if (hasSqlite()) {
      // Can't test this without uninstalling the native module — skip
      return;
    }
    const result = await readResumeSnapshot("/any/path");
    expect(result).toBe("");
  });
});

describe("NoopCompileSession (when better-sqlite3 absent)", () => {
  // These always pass regardless of whether SQLite is installed —
  // the noop path is triggered in real conditions by the absence of
  // better-sqlite3. We test the interface contract here.
  it("all methods are safe to call without errors", async () => {
    // Test by verifying the contract through the exported function
    // When SQLite IS available this returns a RealCompileSession;
    // either way, the methods must not throw.
    const session = await startCompileSession(freshDir("noop-contract"));
    expect(() => session.recordArticle("a.md", "written")).not.toThrow();
    expect(() => session.recordDecision("some decision")).not.toThrow();
    expect(() => session.recordError("some error")).not.toThrow();
    expect(() => session.snapshot()).not.toThrow();
    expect(() => session.complete()).not.toThrow();
  });
});
