/**
 * Prompt loader for the wiki system.
 *
 * Prompts are Markdown files with YAML frontmatter stored in the `prompts/`
 * directory. They can be updated without touching TypeScript code — the
 * system reads them fresh from disk on every call.
 *
 * Resolution order (first match wins):
 *   1. `{wikiRoot}/prompts/{id}.md`  — per-wiki override; create this to
 *      customise a prompt for a specific wiki instance.
 *   2. `{packageRoot}/prompts/{id}.md` — bundled package default; always
 *      present in the installed package.
 *
 * ## Prompt file format
 *
 * ```markdown
 * ---
 * id: my-prompt
 * title: Human-readable name
 * version: 1.0.0
 * description: What this prompt does.
 * status: active          # active | deprecated | testing
 * variables:
 *   VAR_NAME: Description of what to substitute here
 * ---
 * Prompt body. Use {{VAR_NAME}} for template placeholders.
 * Dynamic content is usually appended by the calling script after the body.
 * ```
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PromptMeta {
  id: string;
  title: string;
  version: string;
  description?: string;
  /** Lifecycle status of this prompt. */
  status: "active" | "deprecated" | "testing";
}

/**
 * A loaded prompt ready for use.
 *
 * - `meta`    — parsed frontmatter metadata.
 * - `text`    — raw prompt body (no variable substitution).
 * - `render`  — body with `{{KEY}}` placeholders replaced by provided values.
 */
export interface WikiPrompt {
  readonly meta: PromptMeta;
  readonly text: string;
  render(vars?: Record<string, string>): string;
}

// ---------------------------------------------------------------------------
// Package root resolution
// ---------------------------------------------------------------------------

/**
 * Resolve the package root directory from the location of this module.
 *
 * Both `src/lib/prompt-loader.ts` (test context) and `dist/lib/prompt-loader.js`
 * (runtime) are exactly two directory levels below the package root, so we
 * walk up two `dirname` calls from the file's directory.
 */
function resolvePackageRoot(): string {
  const thisFile = fileURLToPath(import.meta.url);
  return dirname(dirname(dirname(thisFile)));
}

const PACKAGE_PROMPTS_DIR = join(resolvePackageRoot(), "prompts");

// ---------------------------------------------------------------------------
// Frontmatter parser
// ---------------------------------------------------------------------------

interface Parsed {
  meta: Record<string, string>;
  body: string;
}

/**
 * Parse simple YAML frontmatter from a prompt file.
 *
 * Supports scalar `key: value` lines only — no nested YAML, no arrays needed
 * for the metadata fields we use. Multi-word values and quoted values are both
 * handled. Lines starting with `#` inside the frontmatter block are ignored.
 */
function parseFrontmatter(raw: string): Parsed | null {
  const lines = raw.split("\n");
  if (lines[0]?.trim() !== "---") return null;
  const endIdx = lines.indexOf("---", 1);
  if (endIdx === -1) return null;

  const meta: Record<string, string> = {};
  for (const line of lines.slice(1, endIdx)) {
    if (line.trim().startsWith("#")) continue;
    const m = /^([a-zA-Z][a-zA-Z0-9_-]*):\s+(.+)$/.exec(line.trim());
    if (m) meta[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }

  const body = lines.slice(endIdx + 1).join("\n").trimStart();
  return { meta, body };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Load a prompt by ID, searching the wiki-instance directory first then
 * falling back to the package-bundled defaults.
 *
 * @param promptId - The `id` field value of the prompt (matches the filename
 *   stem, e.g. `"compile"` loads `compile.md`).
 * @param wikiRoot - Absolute path to the wiki root directory. A
 *   `prompts/{promptId}.md` here takes precedence over the package default.
 * @throws {Error} When neither the wiki override nor the package default exists.
 * @throws {Error} When the file is missing YAML frontmatter or the `id` field.
 */
export function loadPrompt(promptId: string, wikiRoot: string): WikiPrompt {
  const wikiOverridePath = join(wikiRoot, "prompts", `${promptId}.md`);
  const packageDefaultPath = join(PACKAGE_PROMPTS_DIR, `${promptId}.md`);

  let filePath: string;
  if (existsSync(wikiOverridePath)) {
    filePath = wikiOverridePath;
  } else if (existsSync(packageDefaultPath)) {
    filePath = packageDefaultPath;
  } else {
    throw new Error(
      `Prompt "${promptId}" not found.\n` +
        `  Searched: ${wikiOverridePath}\n` +
        `         ↳  ${packageDefaultPath}\n` +
        `  Create ${wikiRoot}/prompts/${promptId}.md to define a custom prompt.`,
    );
  }

  const raw = readFileSync(filePath, "utf8");
  const parsed = parseFrontmatter(raw);

  if (!parsed) {
    throw new Error(
      `Prompt file has no valid YAML frontmatter (expected "---" on first line): ${filePath}`,
    );
  }

  const { meta: fm, body } = parsed;

  if (!fm.id) {
    throw new Error(`Prompt file is missing required frontmatter field "id": ${filePath}`);
  }

  const meta: PromptMeta = {
    id: fm.id,
    title: fm.title ?? fm.id,
    version: fm.version ?? "0.0.0",
    description: fm.description,
    status: (fm.status as PromptMeta["status"]) ?? "active",
  };

  return {
    meta,
    text: body,
    render(vars?: Record<string, string>): string {
      if (!vars || Object.keys(vars).length === 0) return body;
      return Object.entries(vars).reduce(
        (acc, [key, value]) => acc.replaceAll(`{{${key}}}`, value),
        body,
      );
    },
  };
}
