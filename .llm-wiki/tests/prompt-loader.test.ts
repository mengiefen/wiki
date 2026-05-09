import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadPrompt } from "../src/lib/prompt-loader.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeTmpWiki(): string {
  return mkdtempSync(join(tmpdir(), "wiki-prompt-test-"));
}

function writePromptFile(dir: string, filename: string, content: string): void {
  mkdirSync(join(dir, "prompts"), { recursive: true });
  writeFileSync(join(dir, "prompts", filename), content, "utf8");
}

const VALID_PROMPT = `---
id: test-prompt
title: Test Prompt
version: 1.2.3
description: A prompt for testing.
status: active
---
You are a test assistant. Answer {{QUESTION}} concisely.
`;

const PROMPT_NO_VARS = `---
id: no-vars
title: No Variables
version: 1.0.0
status: active
---
Static prompt body with no placeholders.
`;

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("loadPrompt", () => {
  describe("resolution order", () => {
    it("loads from wikiRoot/prompts/ when override exists", () => {
      const wikiRoot = makeTmpWiki();
      writePromptFile(wikiRoot, "test-prompt.md", VALID_PROMPT);

      const prompt = loadPrompt("test-prompt", wikiRoot);

      expect(prompt.meta.id).toBe("test-prompt");
      expect(prompt.text).toContain("You are a test assistant");
    });

    it("loads from package prompts/ when no wiki override", () => {
      // Empty wiki root — no prompts/ folder. Package defaults exist (flush-extraction, compile, etc.)
      const wikiRoot = makeTmpWiki();

      const prompt = loadPrompt("compile", wikiRoot);

      expect(prompt.meta.id).toBe("compile");
      expect(prompt.text.length).toBeGreaterThan(20);
    });

    it("throws a clear error when prompt is not found in either location", () => {
      const wikiRoot = makeTmpWiki();

      expect(() => loadPrompt("does-not-exist-xyz", wikiRoot)).toThrow(
        /Prompt "does-not-exist-xyz" not found/,
      );
    });

    it("error message includes both searched paths", () => {
      const wikiRoot = makeTmpWiki();

      expect(() => loadPrompt("missing-prompt", wikiRoot)).toThrow(/Searched:/);
    });
  });

  describe("frontmatter parsing", () => {
    it("parses id, title, version, description, status", () => {
      const wikiRoot = makeTmpWiki();
      writePromptFile(wikiRoot, "test-prompt.md", VALID_PROMPT);

      const { meta } = loadPrompt("test-prompt", wikiRoot);

      expect(meta.id).toBe("test-prompt");
      expect(meta.title).toBe("Test Prompt");
      expect(meta.version).toBe("1.2.3");
      expect(meta.description).toBe("A prompt for testing.");
      expect(meta.status).toBe("active");
    });

    it("defaults title to id when title is absent", () => {
      const wikiRoot = makeTmpWiki();
      writePromptFile(
        wikiRoot,
        "minimal.md",
        "---\nid: minimal\nversion: 1.0.0\nstatus: active\n---\nBody.\n",
      );

      const { meta } = loadPrompt("minimal", wikiRoot);

      expect(meta.title).toBe("minimal");
    });

    it("defaults version to 0.0.0 when version is absent", () => {
      const wikiRoot = makeTmpWiki();
      writePromptFile(
        wikiRoot,
        "no-version.md",
        "---\nid: no-version\ntitle: Test\nstatus: active\n---\nBody.\n",
      );

      const { meta } = loadPrompt("no-version", wikiRoot);

      expect(meta.version).toBe("0.0.0");
    });

    it("defaults status to active when status is absent", () => {
      const wikiRoot = makeTmpWiki();
      writePromptFile(
        wikiRoot,
        "no-status.md",
        "---\nid: no-status\ntitle: Test\nversion: 1.0.0\n---\nBody.\n",
      );

      const { meta } = loadPrompt("no-status", wikiRoot);

      expect(meta.status).toBe("active");
    });

    it("throws when file has no frontmatter delimiter", () => {
      const wikiRoot = makeTmpWiki();
      writePromptFile(wikiRoot, "no-fm.md", "Just a plain markdown file with no frontmatter.\n");

      expect(() => loadPrompt("no-fm", wikiRoot)).toThrow(
        /no valid YAML frontmatter/i,
      );
    });

    it("throws when frontmatter is missing the id field", () => {
      const wikiRoot = makeTmpWiki();
      writePromptFile(
        wikiRoot,
        "no-id.md",
        "---\ntitle: Missing ID\nversion: 1.0.0\nstatus: active\n---\nBody.\n",
      );

      expect(() => loadPrompt("no-id", wikiRoot)).toThrow(/missing required frontmatter field "id"/);
    });
  });

  describe("render()", () => {
    it("substitutes {{VAR}} placeholders with provided values", () => {
      const wikiRoot = makeTmpWiki();
      writePromptFile(wikiRoot, "test-prompt.md", VALID_PROMPT);

      const result = loadPrompt("test-prompt", wikiRoot).render({ QUESTION: "foo?" });

      expect(result).toContain("Answer foo? concisely");
      expect(result).not.toContain("{{QUESTION}}");
    });

    it("returns body unchanged when no vars are provided", () => {
      const wikiRoot = makeTmpWiki();
      writePromptFile(wikiRoot, "no-vars.md", PROMPT_NO_VARS);

      const prompt = loadPrompt("no-vars", wikiRoot);
      const rendered = prompt.render();

      expect(rendered).toBe(prompt.text);
    });

    it("returns body unchanged when empty vars object is provided", () => {
      const wikiRoot = makeTmpWiki();
      writePromptFile(wikiRoot, "no-vars.md", PROMPT_NO_VARS);

      const prompt = loadPrompt("no-vars", wikiRoot);
      const rendered = prompt.render({});

      expect(rendered).toBe(prompt.text);
    });

    it("replaces all occurrences of the same placeholder", () => {
      const wikiRoot = makeTmpWiki();
      writePromptFile(
        wikiRoot,
        "multi.md",
        "---\nid: multi\ntitle: Multi\nversion: 1.0.0\nstatus: active\n---\n{{X}} and {{X}} again.\n",
      );

      const rendered = loadPrompt("multi", wikiRoot).render({ X: "hello" });

      expect(rendered).toBe("hello and hello again.\n");
    });

    it("leaves unknown placeholders untouched", () => {
      const wikiRoot = makeTmpWiki();
      writePromptFile(wikiRoot, "test-prompt.md", VALID_PROMPT);

      const rendered = loadPrompt("test-prompt", wikiRoot).render({ UNUSED: "irrelevant" });

      expect(rendered).toContain("{{QUESTION}}");
    });
  });

  describe("package defaults (bundled prompts)", () => {
    it("flush-extraction prompt has correct id and body", () => {
      const wikiRoot = makeTmpWiki();

      const prompt = loadPrompt("flush-extraction", wikiRoot);

      expect(prompt.meta.id).toBe("flush-extraction");
      expect(prompt.text.length).toBeGreaterThan(10);
    });

    it("query prompt has correct id", () => {
      const wikiRoot = makeTmpWiki();

      const prompt = loadPrompt("query", wikiRoot);

      expect(prompt.meta.id).toBe("query");
    });

    it("lint-contradiction prompt has correct id", () => {
      const wikiRoot = makeTmpWiki();

      const prompt = loadPrompt("lint-contradiction", wikiRoot);

      expect(prompt.meta.id).toBe("lint-contradiction");
    });
  });
});
