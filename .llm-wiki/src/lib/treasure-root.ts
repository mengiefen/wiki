import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

/**
 * Default path for the global treasure root.
 *
 * Used when neither `WIKI_TREASURE_ROOT` nor an explicit override is provided.
 */
export const DEFAULT_TREASURE_ROOT = "~/uV/treasure";

/**
 * Resolve the absolute path of the global treasure root.
 *
 * @param override - Explicit path that takes priority over everything else.
 *   Supports `~` expansion.
 * @returns Absolute path to the treasure root directory.
 *
 * @remarks
 * Resolution priority:
 * 1. `override` argument (if provided)
 * 2. `WIKI_TREASURE_ROOT` environment variable
 * 3. {@link DEFAULT_TREASURE_ROOT} (`~/uV/treasure`)
 */
export function resolveTreasureRoot(override?: string): string {
  const raw = override ?? process.env.WIKI_TREASURE_ROOT ?? DEFAULT_TREASURE_ROOT;
  if (raw.startsWith("~/")) {
    return resolve(homedir(), raw.slice(2));
  }
  if (isAbsolute(raw)) return raw;
  return resolve(process.cwd(), raw);
}

/**
 * Return `true` when the treasure root exists and contains a `knowledge/`
 * subdirectory, indicating it has been initialised.
 *
 * @param treasureRoot - Absolute path to test.
 */
export function treasureRootValid(treasureRoot: string): boolean {
  return existsSync(treasureRoot) && existsSync(`${treasureRoot}/knowledge`);
}

/**
 * Scaffold the treasure root directory structure.
 *
 * @param treasureRoot - Absolute path where the treasure root should be created.
 *
 * @remarks
 * Creates the following layout (idempotent — safe to call on an existing root):
 * ```
 * <root>/
 * ├── knowledge/
 * │   ├── concepts/
 * │   ├── decisions/
 * │   ├── patterns/
 * │   ├── pitfalls/
 * │   ├── learned/
 * │   └── index.md   (stub; never overwritten)
 * ```
 */
export function scaffoldTreasureRoot(treasureRoot: string): void {
  for (const sub of [
    "",
    "knowledge",
    "knowledge/concepts",
    "knowledge/decisions",
    "knowledge/patterns",
    "knowledge/pitfalls",
    "knowledge/learned",
  ]) {
    mkdirSync(`${treasureRoot}/${sub}`.replace(/\/$/, ""), { recursive: true });
  }

  const indexPath = `${treasureRoot}/knowledge/index.md`;
  if (!existsSync(indexPath)) {
    const stub = [
      "# Root Knowledge Index",
      "",
      "> Global cross-project knowledge. Articles here apply to all codebases.",
      "> Add entries under `concepts/`, `decisions/`, `patterns/`, or `pitfalls/`.",
      "",
      "## concepts",
      "",
      "## decisions",
      "",
      "## patterns",
      "",
      "## pitfalls",
      "",
    ].join("\n");
    writeFileSync(indexPath, stub, "utf8");
  }
}
