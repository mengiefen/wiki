import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { runHeadlessPrompt } from "../lib/copilot.js";
import { loadPrompt } from "../lib/prompt-loader.js";
import { resolveWikiRoot } from "../lib/wiki-root.js";

export interface LintIssue {
  check: string;
  message: string;
}

const KNOWLEDGE_SUBDIRS = ["concepts", "connections", "qa"] as const;
const FRONTMATTER_REQUIRED_KEYS = ["title", "sources"] as const;

/**
 * Run the structural (free, offline) portion of the wiki health check.
 *
 * Seven checks are performed:
 *   1. `index-exists`        — `knowledge/index.md` is present
 *   2. `agents-exists`       — `AGENTS.md` schema is present
 *   3. `frontmatter`         — every article begins with `---\n`
 *   4. `frontmatter-keys`    — frontmatter has required keys (title, sources)
 *   5. `frontmatter-duplicates` — no duplicate top-level YAML keys
 *   6. `wikilink-format`     — bodies use `[[basename]]`, not
 *                              `[[concepts/foo.md]]` and not markdown links
 *   7. `orphans`             — no compiled article is unreachable from index
 */
export function runStructuralLint(wikiRoot: string): LintIssue[] {
  const issues: LintIssue[] = [];
  const knowledgeDir = join(wikiRoot, "knowledge");

  // 1. index exists
  const indexPath = join(knowledgeDir, "index.md");
  const indexContent = existsSync(indexPath) ? readFileSync(indexPath, "utf8") : "";
  if (!indexContent) {
    issues.push({ check: "index-exists", message: "Missing knowledge/index.md" });
  }

  // 2. AGENTS.md exists
  if (!existsSync(join(wikiRoot, "AGENTS.md"))) {
    issues.push({ check: "agents-exists", message: "Missing AGENTS.md" });
  }

  // Walk every article in the three knowledge subdirs
  const allArticles: string[] = [];
  for (const sub of KNOWLEDGE_SUBDIRS) {
    const dir = join(knowledgeDir, sub);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
    for (const fileName of readdirSync(dir)) {
      if (!fileName.endsWith(".md")) continue;
      const relPath = `${sub}/${fileName}`;
      allArticles.push(relPath);
      const content = readFileSync(join(dir, fileName), "utf8");

      // 3. frontmatter present
      if (!content.startsWith("---\n")) {
        issues.push({
          check: "frontmatter",
          message: `${relPath} missing YAML frontmatter`,
        });
        continue; // skip key-check on malformed frontmatter
      }

      // 4. required frontmatter keys
      const closeIdx = content.indexOf("\n---", 4);
      const block = closeIdx > 0 ? content.slice(4, closeIdx) : "";
      for (const key of FRONTMATTER_REQUIRED_KEYS) {
        if (!new RegExp(`^${key}:`, "m").test(block)) {
          issues.push({
            check: "frontmatter-keys",
            message: `${relPath} missing \`${key}:\` field`,
          });
        }
      }

      // 5. duplicate top-level frontmatter keys
      const seen = new Map<string, number>();
      for (const line of block.split("\n")) {
        const m = line.match(/^([A-Za-z0-9_-]+):/);
        if (!m) continue;
        const key = m[1]!;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
      for (const [key, count] of seen) {
        if (count > 1) {
          issues.push({
            check: "frontmatter-duplicates",
            message: `${relPath} has duplicate frontmatter key \`${key}:\``,
          });
        }
      }

      // 6. wikilink format check (body only, after frontmatter).
      // Strip fenced code blocks and inline code so pedagogical examples
      // like `[[concepts/x.md]]` inside ``` ... ``` or `...` don't trigger.
      const body = closeIdx > 0 ? content.slice(closeIdx + 4) : content;
      const bodyForLint = body
        .replace(/```[\s\S]*?```/g, "")
        .replace(/`[^`\n]*`/g, "");
      const badWikilink = bodyForLint.match(/\[\[[^\]]*\.md[^\]]*\]\]/);
      if (badWikilink) {
        issues.push({
          check: "wikilink-format",
          message: `${relPath} uses non-shortest-path wikilink: ${badWikilink[0]}`,
        });
      }
      const badMdLink = bodyForLint.match(/\]\((?:concepts|connections|qa)\/[^)]+\.md\)/);
      if (badMdLink) {
        issues.push({
          check: "wikilink-format",
          message: `${relPath} uses markdown link instead of wikilink: ${badMdLink[0]}`,
        });
      }
    }
  }

  // 7. orphans — every article must be referenced by index
  if (indexContent) {
    for (const relPath of allArticles) {
      const stem = relPath.replace(/\.md$/, "").split("/").pop() ?? relPath;
      const referenced =
        indexContent.includes(`[[${stem}]]`) ||
        indexContent.includes(`[[${relPath.replace(/\.md$/, "")}]]`) ||
        indexContent.includes(relPath);
      if (!referenced) {
        issues.push({
          check: "orphans",
          message: `${relPath} not referenced from knowledge/index.md`,
        });
      }
    }
  }

  return issues;
}

/**
 * The seventh, LLM-driven check: ask Copilot to flag any internal
 * contradictions between articles. Skipped when `--structural-only` is
 * passed.
 */
export async function runLlmContradictionLint(
  wikiRoot: string,
  runPrompt: (p: string) => Promise<string> = runHeadlessPrompt,
): Promise<LintIssue[]> {
  const knowledgeDir = join(wikiRoot, "knowledge");
  const conceptsDir = join(knowledgeDir, "concepts");
  if (!existsSync(conceptsDir)) return [];
  const files = readdirSync(conceptsDir).filter((f) => f.endsWith(".md"));
  if (files.length < 2) return [];

  const bundled = files
    .map((f) => `## ${f}\n\n${readFileSync(join(conceptsDir, f), "utf8")}`)
    .join("\n\n");

  const prompt = [
    loadPrompt("lint-contradiction", wikiRoot).text,
    "",
    bundled,
  ].join("\n");

  const raw = (await runPrompt(prompt)).trim();
  const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : raw;
  try {
    const arr = JSON.parse(candidate) as unknown;
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((x): x is string => typeof x === "string")
      .map((m) => ({ check: "contradiction", message: m }));
  } catch {
    return [
      {
        check: "contradiction",
        message: `LLM output was not valid JSON: ${raw.slice(0, 200)}`,
      },
    ];
  }
}

export async function main(): Promise<void> {
  const wikiRoot = resolveWikiRoot(import.meta.url);
  const structuralOnly = process.argv.includes("--structural-only");
  const issues = runStructuralLint(wikiRoot);

  if (!structuralOnly) {
    try {
      const llmIssues = await runLlmContradictionLint(wikiRoot);
      issues.push(...llmIssues);
    } catch (err) {
      issues.push({
        check: "contradiction",
        message: `LLM check failed: ${(err as Error).message}`,
      });
    }
  }

  if (issues.length === 0) {
    process.stdout.write("Lint OK\n");
    return;
  }

  for (const issue of issues) {
    process.stdout.write(`[${issue.check}] ${issue.message}\n`);
  }
  process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    process.stderr.write(`lint failed: ${(err as Error).message}\n`);
    process.exitCode = 1;
  });
}
