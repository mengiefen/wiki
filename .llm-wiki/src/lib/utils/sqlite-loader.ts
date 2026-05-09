/**
 * sqlite-loader — Optional `better-sqlite3` loader with graceful fallback.
 *
 * Importing this module never throws. When `better-sqlite3` is not installed
 * (or fails to load its native binary), `hasSqlite()` returns `false` and
 * `loadDatabase()` returns `null`. All session-db callers must check
 * `hasSqlite()` and degrade to a no-op when it returns `false`.
 *
 * @example
 * ```typescript
 * import { hasSqlite, loadDatabase } from "./sqlite-loader.js";
 *
 * if (!hasSqlite()) {
 *   // SQLite unavailable — session persistence disabled
 *   return;
 * }
 * const db = loadDatabase("/path/to/file.db");
 * ```
 */

// `better-sqlite3` uses `export =` (CJS). Importing under an alias lets us
// reference the namespace members without hitting TS2709 ("cannot use
// namespace as a type").
import type BetterSqlite3 from "better-sqlite3";

// ─────────────────────────────────────────────────────────
// Types re-exported for callers that need them
// ─────────────────────────────────────────────────────────

/** The instance type returned by `new BetterSqlite3(...)`. */
export type Database = BetterSqlite3.Database;

// ─────────────────────────────────────────────────────────
// Lazy-loaded module handle
// ─────────────────────────────────────────────────────────

type DatabaseConstructor = new (
  filename: string,
  options?: { readonly?: boolean; fileMustExist?: boolean },
) => BetterSqlite3.Database;

let _ctor: DatabaseConstructor | null | undefined = undefined;

function loadCtor(): DatabaseConstructor | null {
  if (_ctor !== undefined) return _ctor;
  try {
    // Dynamic require so bundlers and TypeScript don't hard-fail when the
    // optional dep is absent. The `as` cast is safe: we verified the shape
    // before assigning.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("better-sqlite3") as { default?: DatabaseConstructor } | DatabaseConstructor;
    _ctor = (typeof mod === "function" ? mod : (mod as { default?: DatabaseConstructor }).default) as DatabaseConstructor ?? null;
  } catch {
    _ctor = null;
  }
  return _ctor;
}

// ─────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────

/**
 * Returns `true` when `better-sqlite3` is installed and its native addon
 * loaded successfully. When `false`, all session persistence is disabled.
 */
export function hasSqlite(): boolean {
  return loadCtor() !== null;
}

/**
 * Opens or creates a SQLite database file. Returns `null` when
 * `better-sqlite3` is unavailable.
 *
 * @param filename - Absolute path to the `.db` file, or `":memory:"` for tests.
 * @param options  - Optional `better-sqlite3` open options.
 */
export function loadDatabase(
  filename: string,
  options?: { readonly?: boolean; fileMustExist?: boolean },
): BetterSqlite3.Database | null {
  const Ctor = loadCtor();
  if (!Ctor) return null;
  return new Ctor(filename, options);
}

/** Reset the cached constructor — test helper only. */
export function _resetSqliteLoaderCache(): void {
  _ctor = undefined;
}
