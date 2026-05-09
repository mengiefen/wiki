/**
 * Resolve the wiki root directory.
 *
 * Priority:
 *   1. `WIKI_ROOT` env var (absolute or relative to cwd)
 *   2. The script's own location: `<wiki-root>/dist/scripts/<file>.js`
 *      → walk up two levels from `dist/scripts/` to reach `<wiki-root>/`.
 *
 * This lets `node dist/scripts/flush.js` work from any cwd, and lets the
 * production `wrapper.ts` spawn child scripts without setting env vars.
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function resolveWikiRoot(importMetaUrl: string): string {
  if (process.env.WIKI_ROOT) {
    return resolve(process.env.WIKI_ROOT);
  }
  // <wiki-root>/dist/scripts/<file>.js → ../.. = <wiki-root>
  const here = dirname(fileURLToPath(importMetaUrl));
  return resolve(here, "..", "..");
}
