/**
 * run-pool — In-flight-capped concurrent worker pool.
 *
 * Ported and adapted from context-mode (mksglu/context-mode
 * src/concurrency/runPool.ts). A generic primitive for running N independent
 * async jobs with at most M in-flight at once.
 *
 * Used by:
 * - The ingest pipeline to process multiple source files in parallel
 * - Any batch operation where sequential processing is unnecessarily slow
 *
 * Compared to Promise.all(): runPool lets you cap concurrency without
 * juggling semaphores manually, and it preserves output order while
 * jobs complete out of order.
 *
 * @example
 * ```typescript
 * import { runPool } from "./run-pool.js";
 *
 * const results = await runPool(
 *   filePaths.map((p) => ({ run: () => ingestFile(p) })),
 *   { concurrency: 4 },
 * );
 * for (const r of results.settled) {
 *   if (r.status === "fulfilled") process(r.value);
 * }
 * ```
 */

import { cpus } from "node:os";

// ─────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────

/** A single unit of work to run in the pool. */
export interface PoolJob<T> {
  run(): Promise<T>;
}

export interface RunPoolOptions {
  /**
   * Hard concurrency cap (1–N). Auto-clamped to the actual job count so
   * you can safely pass a high value like `Infinity` for small batches.
   */
  concurrency: number;
  /**
   * Also clamp concurrency by `os.cpus().length` to prevent
   * memory-pressure issues on low-core machines. Default: false.
   */
  capByCpuCount?: boolean;
  /**
   * Optional per-job completion callback. Called with the job index and
   * its settled result immediately after the job finishes, useful for
   * progress reporting or metrics.
   */
  onSettled?: (idx: number, result: PromiseSettledResult<unknown>) => void;
}

export interface RunPoolResult<T> {
  /** Per-index settled result, ordered by input index (not completion order). */
  settled: PromiseSettledResult<T>[];
  /** Concurrency actually used after all caps applied. */
  effectiveConcurrency: number;
  /** True when effectiveConcurrency was reduced from the requested value. */
  capped: boolean;
}

// ─────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────

/**
 * Run all jobs with at most `concurrency` in-flight at once.
 *
 * Returns a Promise.allSettled-style result array so one job's failure
 * cannot abort the others. Output order matches input order regardless
 * of completion order.
 *
 * @param jobs - Array of jobs to run.
 * @param opts - Concurrency and optional settings.
 */
export async function runPool<T>(
  jobs: PoolJob<T>[],
  opts: RunPoolOptions,
): Promise<RunPoolResult<T>> {
  const { concurrency, capByCpuCount = false, onSettled } = opts;

  if (jobs.length === 0) {
    return { settled: [], effectiveConcurrency: 0, capped: false };
  }

  const requested = Math.max(1, concurrency);
  const cpuCap = capByCpuCount ? Math.max(1, cpus().length) : requested;
  const effectiveConcurrency = Math.min(requested, cpuCap, jobs.length);
  const capped = effectiveConcurrency < requested;

  const settled: PromiseSettledResult<T>[] = new Array(jobs.length);
  let nextIdx = 0;

  async function worker(): Promise<void> {
    while (true) {
      const idx = nextIdx++;
      if (idx >= jobs.length) return;
      try {
        const value = await jobs[idx].run();
        settled[idx] = { status: "fulfilled", value };
      } catch (err) {
        settled[idx] = { status: "rejected", reason: err };
      }
      onSettled?.(idx, settled[idx]);
    }
  }

  const workers: Promise<void>[] = [];
  for (let w = 0; w < effectiveConcurrency; w++) workers.push(worker());
  await Promise.allSettled(workers);

  return { settled, effectiveConcurrency, capped };
}
