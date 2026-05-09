import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildSpateReport, renderSpateReport } from "../reports/spate.js";
import { resolveWikiRoot } from "../lib/wiki-root.js";

/**
 * `aha-report.js` — generate today's SPATE overview report.
 *
 * Usage:
 *   node dist/scripts/aha-report.js
 *   node dist/scripts/aha-report.js --stdout   # print to stdout instead of file
 *
 * Writes `<wikiRoot>/daily/<YYYY-MM-DD>-spate.md` by default.
 * With `--stdout`, prints the markdown to stdout and does not write a file.
 *
 * Exits 0 always (safe for hook invocation).
 */
async function main(): Promise<void> {
  const wikiRoot = resolveWikiRoot(import.meta.url);
  const stdout = process.argv.includes("--stdout");
  const now = new Date();

  const report = await buildSpateReport(wikiRoot, now);
  const md = renderSpateReport(report);

  if (stdout) {
    process.stdout.write(md);
    return;
  }

  const day = report.date;
  const dailyDir = join(wikiRoot, "daily");
  await mkdir(dailyDir, { recursive: true });
  const outPath = join(dailyDir, `${day}-spate.md`);
  await writeFile(outPath, md, "utf8");
  process.stdout.write(
    `[aha-report] wrote ${outPath} (entries=${report.totalKnowledgeEntries} violations=${report.lintViolations.length})\n`,
  );
}

main().catch((err) => {
  process.stderr.write(`[aha-report] fatal: ${(err as Error).message}\n`);
  process.exit(0);
});
