/**
 * auto-memory — Discovers and searches agent instruction files for context.
 *
 * Ported and adapted from context-mode (mksglu/context-mode
 * src/search/auto-memory.ts). Searches well-known instruction files used by
 * each coding agent (CLAUDE.md, AGENTS.md, GEMINI.md, etc.) and their
 * persistent memory directories for relevant context to inject alongside the
 * wiki knowledge index.
 *
 * Why this exists
 * ───────────────
 * Each agent platform stores project-level and user-level memory in different
 * convention files. A wiki compile session should be aware of project rules,
 * past decisions, and active constraints — exactly the content that lives in
 * these files. Without auto-memory, the compile agent only knows the wiki
 * index; WITH it, it also picks up project conventions from CLAUDE.md,
 * previous architectural decisions from memory/, and cross-agent rules from
 * AGENTS.md.
 *
 * Supported instruction files (all platforms):
 * - `CLAUDE.md`                — Claude Code project instructions
 * - `.claude/CLAUDE.md`        — Claude Code project-level (alternate)
 * - `AGENTS.md`                — Multi-agent generic conventions (OpenAI/others)
 * - `GEMINI.md`                — Gemini CLI project instructions
 * - `.github/copilot-instructions.md` — GitHub Copilot instructions
 * - `COPILOT-INSTRUCTIONS.md`  — Copilot root-level instructions
 * - `CURSOR-RULES.md`          — Cursor AI rules
 * - `.cursorrules`             — Cursor legacy format
 *
 * Supported memory directories:
 * - `~/.claude/memory/`        — Claude Code global memory
 * - `~/.gemini/memory/`        — Gemini CLI global memory
 * - `~/.config/pi/memory/`     — Pi Coding Agent global memory
 *
 * @example
 * ```typescript
 * import { searchAutoMemory } from "./auto-memory.js";
 *
 * const results = searchAutoMemory(
 *   ["typescript strict mode", "error handling patterns"],
 *   { projectDir: process.cwd(), limit: 5 },
 * );
 * for (const r of results) {
 *   console.log(r.source, r.content);
 * }
 * ```
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import { homedir } from "node:os";

// ─────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────

export interface AutoMemoryResult {
  /** Display title including the source label. */
  title: string;
  /** Extracted snippet around the first matching term. */
  content: string;
  /** Short relative label, e.g. `"project/CLAUDE.md"` or `"memory/db-decisions.md"`. */
  source: string;
  /** Always `"auto-memory"` — enables callers to filter or type-narrow. */
  origin: "auto-memory";
  /** ISO 8601 modification time of the source file. */
  timestamp?: string;
}

export interface AutoMemoryOptions {
  /** Project root to scan for project-level instruction files. */
  projectDir?: string;
  /** Maximum number of results to return. Default: 5. */
  limit?: number;
  /**
   * Extra instruction file names or relative paths to check in projectDir
   * in addition to the built-in set.
   */
  extraInstructionFiles?: string[];
  /**
   * Extra memory directory paths to scan. Absolute or relative to projectDir.
   */
  extraMemoryDirs?: string[];
  /**
   * Byte limit per file. Files larger than this are skipped. Default: 500 KB.
   * Prevents loading enormous generated files.
   */
  maxFileSizeBytes?: number;
}

// ─────────────────────────────────────────────────────────
// Built-in convention paths
// ─────────────────────────────────────────────────────────

/**
 * Standard project-level instruction files checked in the project root.
 * Checked in this order; first match wins for each filename.
 */
const PROJECT_INSTRUCTION_FILES = [
  "CLAUDE.md",
  ".claude/CLAUDE.md",
  "AGENTS.md",
  "GEMINI.md",
  "COPILOT-INSTRUCTIONS.md",
  ".github/copilot-instructions.md",
  "CURSOR-RULES.md",
  ".cursorrules",
];

/**
 * User-level memory directories for each agent platform.
 * These store persistent memories from prior sessions.
 */
const USER_MEMORY_DIRS = [
  join(homedir(), ".claude", "memory"),
  join(homedir(), ".gemini", "memory"),
  join(homedir(), ".config", "pi", "memory"),
];

// ─────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────

/**
 * Search agent instruction files and memory directories for content
 * matching any of the given query terms.
 *
 * Each query string is split into individual words; a file matches when ANY
 * word from ANY query appears as a whole-word match (case-insensitive). A
 * 200-char prefix + 500-char suffix snippet around the first match is
 * returned, expanded to paragraph boundaries where possible.
 *
 * @param queries - Array of search queries (words or short phrases).
 * @param opts    - Search options.
 * @returns Up to `limit` matching results, ordered by source discovery order.
 */
export function searchAutoMemory(
  queries: string[],
  opts: AutoMemoryOptions = {},
): AutoMemoryResult[] {
  const {
    projectDir,
    limit = 5,
    extraInstructionFiles = [],
    extraMemoryDirs = [],
    maxFileSizeBytes = 500_000,
  } = opts;

  const results: AutoMemoryResult[] = [];
  const candidates = collectCandidates(projectDir, extraInstructionFiles, extraMemoryDirs);

  for (const candidate of candidates) {
    if (results.length >= limit) break;

    const result = searchCandidate(candidate, queries, maxFileSizeBytes);
    if (result) results.push(result);
  }

  return results.slice(0, limit);
}

/**
 * Collect all candidate files to search, ordered by:
 * 1. Project-level instruction files
 * 2. User-level memory directory files (.md only)
 * 3. Extra instruction files (user-provided)
 * 4. Extra memory directory files (user-provided)
 */
function collectCandidates(
  projectDir: string | undefined,
  extraInstructionFiles: string[],
  extraMemoryDirs: string[],
): Array<{ path: string; label: string }> {
  const candidates: Array<{ path: string; label: string }> = [];

  // 1. Project-level instruction files
  if (projectDir) {
    for (const rel of [...PROJECT_INSTRUCTION_FILES, ...extraInstructionFiles]) {
      const p = isAbsolute(rel) ? rel : join(projectDir, rel);
      if (existsSync(p)) {
        candidates.push({ path: p, label: `project/${rel}` });
      }
    }
  }

  // 2. User-level memory directories
  for (const memDir of USER_MEMORY_DIRS) {
    if (!existsSync(memDir)) continue;
    try {
      const files = readdirSync(memDir)
        .filter((f) => f.endsWith(".md"))
        .sort(); // deterministic order
      for (const file of files) {
        candidates.push({
          path: join(memDir, file),
          label: `memory/${file}`,
        });
      }
    } catch {
      // Directory inaccessible; skip silently
    }
  }

  // 3. Extra memory dirs
  for (const dir of extraMemoryDirs) {
    const resolved = projectDir && !isAbsolute(dir) ? join(projectDir, dir) : dir;
    if (!existsSync(resolved)) continue;
    try {
      const files = readdirSync(resolved)
        .filter((f) => f.endsWith(".md"))
        .sort();
      for (const file of files) {
        candidates.push({
          path: join(resolved, file),
          label: `extra-memory/${file}`,
        });
      }
    } catch {
      // Skip inaccessible dirs
    }
  }

  return candidates;
}

/**
 * Search a single candidate file for any matching query term.
 *
 * Returns an {@link AutoMemoryResult} when at least one term matches, or
 * `null` when no match is found or the file cannot be read.
 */
function searchCandidate(
  candidate: { path: string; label: string },
  queries: string[],
  maxFileSizeBytes: number,
): AutoMemoryResult | null {
  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(candidate.path);
    if (stat.size > maxFileSizeBytes) return null;
  } catch {
    return null;
  }

  let content: string;
  try {
    content = readFileSync(candidate.path, "utf-8");
  } catch {
    return null;
  }

  const contentLower = content.toLowerCase();

  for (const query of queries) {
    // Split query into terms; require at least 3 chars per term to avoid
    // matching noise like "a", "is", "in".
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 3);

    if (terms.length === 0) continue;

    const matchTerm = terms.find((term) => {
      try {
        return new RegExp(`\\b${escapeRegex(term)}\\b`, "i").test(content);
      } catch {
        return contentLower.includes(term);
      }
    });

    if (!matchTerm) continue;

    const firstMatch = contentLower.indexOf(matchTerm);
    const snippet = extractSnippet(content, firstMatch);

    return {
      title: `[auto-memory] ${candidate.label}`,
      content: snippet,
      source: candidate.label,
      origin: "auto-memory",
      timestamp: stat.mtime.toISOString(),
    };
  }

  return null;
}

/**
 * Extract a paragraph-aligned snippet from content around the match position.
 *
 * Expands the window 200 chars before and 500 chars after the match, then
 * snaps both ends to the nearest `\n\n` paragraph boundary for readability.
 */
function extractSnippet(content: string, matchIdx: number): string {
  let start = Math.max(0, matchIdx - 200);
  let end = Math.min(content.length, matchIdx + 500);

  const prevBlank = content.lastIndexOf("\n\n", start);
  if (prevBlank >= 0) start = prevBlank + 2;

  const nextBlank = content.indexOf("\n\n", end);
  if (nextBlank >= 0) end = nextBlank;

  return content.slice(start, end).trim();
}

/** Escapes a string for use in a RegExp. */
function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
