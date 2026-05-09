import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type {
  HandlerContext,
  SessionStartInput,
  SessionStartOutput,
} from "../../lib/hook-events.js";
import { hasSqlite } from "../../lib/utils/sqlite-loader.js";
import type { MemoryConfig } from "../../agents/types.js";

const HOT_LIMIT = 5_000;
const DAILY_LIMIT = 3_000;
const INDEX_LIMIT = 15_000;

function readSlice(path: string, max: number): string | null {
  if (!existsSync(path)) return null;
  return readFileSync(path, "utf8").slice(0, max);
}

/**
 * Walks up from startDir looking for a .harness file (max 3 levels).
 * Returns the parsed config and the directory containing the file, or null.
 *
 * @param startDir - Directory to start searching from.
 * @returns Tuple of [config, projectRoot] or null when not found.
 */
export function loadMemoryConfig(
  startDir: string,
): { config: MemoryConfig; projectRoot: string } | null {
  let current = startDir;
  for (let i = 0; i < 4; i++) {
    const harnessPath = join(current, ".harness");
    if (existsSync(harnessPath)) {
      try {
        const config = JSON.parse(readFileSync(harnessPath, "utf8")) as MemoryConfig;
        return { config, projectRoot: current };
      } catch {
        return null;
      }
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

/**
 * Builds the <agent_memory> XML block for the current project.
 * Returns null when SQLite is unavailable or no sessions exist.
 *
 * @param projectRoot - Absolute path to the project root containing .harness.
 * @param config      - Parsed .harness configuration.
 * @returns XML string or null.
 */
async function buildAgentMemoryXml(
  projectRoot: string,
  config: MemoryConfig,
): Promise<string | null> {
  if (!hasSqlite()) return null;
  const dbPath = join(projectRoot, config.memory_db);
  if (!existsSync(dbPath)) return null;
  try {
    const { AgentMemoryDB } = await import("../../agents/memory-db.js");
    const { buildMemoryContext } = await import("../../agents/context.js");
    const db = new AgentMemoryDB(dbPath);
    try {
      return buildMemoryContext(db, config);
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/**
 * sessionStart handler — injects compiled hot/daily/index context + agent memory.
 *
 * Returns null when nothing exists yet, so Copilot is not handed an empty
 * additionalContext string.
 */
export async function handle(
  _input: SessionStartInput,
  ctx: HandlerContext,
): Promise<SessionStartOutput | null> {
  const day = ctx.now.toISOString().slice(0, 10);
  const parts: string[] = [];

  // ── Agent Memory XML (prepended first) ───────────────────────────────────
  const harness = loadMemoryConfig(ctx.wikiRoot);
  if (harness) {
    const xml = await buildAgentMemoryXml(harness.projectRoot, harness.config);
    if (xml) parts.push(xml);
  }

  const hot = readSlice(join(ctx.wikiRoot, "knowledge", "hot.md"), HOT_LIMIT);
  if (hot) parts.push(hot);

  const daily = readSlice(join(ctx.wikiRoot, "daily", `${day}.md`), DAILY_LIMIT);
  if (daily) parts.push(daily);

  const index = readSlice(join(ctx.wikiRoot, "knowledge", "index.md"), INDEX_LIMIT);
  if (index) parts.push(index);

  if (parts.length === 0) return null;
  return { additionalContext: parts.join("\n---\n") };
}
