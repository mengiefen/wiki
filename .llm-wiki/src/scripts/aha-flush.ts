import { listSessions } from "../capture/buffer-read.js";
import { runAhaPipeline } from "../capture/pipeline.js";
import { promoteSession } from "../compile/promoter.js";
import { resolveWikiRoot } from "../lib/wiki-root.js";

/**
 * `aha-flush.js` — run the deterministic aha pipeline against one (or all)
 * captured session buffers and write candidates to `_dryrun/`.
 *
 * Usage:
 *   node dist/scripts/aha-flush.js --session <id>
 *   node dist/scripts/aha-flush.js --all
 *   node dist/scripts/aha-flush.js --session <id> --promote
 *   node dist/scripts/aha-flush.js --all --promote
 *
 * With `--promote`, eligible fix/feature candidates are automatically written
 * to `knowledge/` after the dry-run pass.
 *
 * Designed for the detached spawn from the sessionEnd handler. Never throws;
 * any error is logged to stderr and the script exits 0.
 */
async function main(): Promise<void> {
  const wikiRoot = resolveWikiRoot(import.meta.url);
  const args = parseArgs(process.argv.slice(2));
  const now = new Date();

  const sessions = args.session ? [args.session] : await listSessions(wikiRoot);
  if (sessions.length === 0) {
    process.stdout.write("[aha-flush] no sessions to process\n");
    return;
  }

  const day = now.toISOString().slice(0, 10);

  for (const sid of sessions) {
    try {
      const r = await runAhaPipeline(wikiRoot, sid, { now });
      process.stdout.write(
        `[aha-flush] ${sid}: mode=${r.mode} candidates=${r.candidates.length} files=${r.dryRunFiles.length}\n`,
      );
      if (args.promote && r.dryRunFiles.length > 0) {
        const promoted = await promoteSession(wikiRoot, sid, day);
        process.stdout.write(
          `[aha-flush] ${sid}: promoted=${promoted.length} (${promoted.map((p) => p.slug).join(", ")})\n`,
        );
      }
    } catch (err) {
      process.stderr.write(`[aha-flush] ${sid}: ${(err as Error).message}\n`);
    }
  }
}

function parseArgs(argv: string[]): { session?: string; all: boolean; promote: boolean } {
  let session: string | undefined;
  let all = false;
  let promote = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--session" && i + 1 < argv.length) {
      session = argv[i + 1];
      i++;
    } else if (argv[i] === "--all") {
      all = true;
    } else if (argv[i] === "--promote") {
      promote = true;
    }
  }
  return { session, all, promote };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    process.stderr.write(`[aha-flush] fatal: ${(err as Error).message}\n`);
    process.exit(0);
  });
}
