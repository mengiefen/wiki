import { lintKnowledgeDir } from "../lint/knowledge-lint.js";
import { manageHotTier } from "../lint/hot-tier.js";
import { resolveWikiRoot } from "../lib/wiki-root.js";

/**
 * `aha-lint.js` — walk `knowledge/` and report all lint violations.
 *
 * Usage:
 *   node dist/scripts/aha-lint.js
 *   node dist/scripts/aha-lint.js --strict   # exit 1 on any error
 *   node dist/scripts/aha-lint.js --fix-hot-tier --max-hot 20
 *
 * Without `--strict`, always exits 0 (warnings only). With `--strict`, exits
 * 1 when any lint error is found (suitable for CI gates).
 */
async function main(): Promise<void> {
  const wikiRoot = resolveWikiRoot(import.meta.url);
  const strict = process.argv.includes("--strict");
  const fixHotTier = process.argv.includes("--fix-hot-tier");
  const maxHot = readNumberFlag("--max-hot", 20);

  if (fixHotTier) {
    const hot = await manageHotTier(wikiRoot, { maxHot });
    process.stdout.write(
      `[aha-lint] hot-tier: before=${hot.hotBefore} demoted=${hot.demoted.length} max=${maxHot}\n`,
    );
  }

  const errors = await lintKnowledgeDir(wikiRoot);

  if (errors.length === 0) {
    process.stdout.write("[aha-lint] knowledge/ clean — no violations\n");
    return;
  }

  for (const e of errors) {
    const level = strict ? "error" : "warn";
    process.stderr.write(`[aha-lint] ${level}: ${e.file}: [${e.rule}] ${e.message}\n`);
  }

  process.stdout.write(
    `[aha-lint] ${errors.length} violation(s) found${strict ? " — failing (--strict)" : ""}\n`,
  );

  if (strict) process.exit(1);
}

function readNumberFlag(name: string, fallback: number): number {
  const idx = process.argv.indexOf(name);
  if (idx < 0 || idx + 1 >= process.argv.length) return fallback;
  const parsed = Number(process.argv[idx + 1]);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

main().catch((err) => {
  process.stderr.write(`[aha-lint] fatal: ${(err as Error).message}\n`);
  process.exit(0);
});
