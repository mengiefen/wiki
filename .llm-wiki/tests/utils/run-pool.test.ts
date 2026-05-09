import { describe, it, expect } from "vitest";
import { runPool } from "../../src/lib/utils/run-pool.js";
import type { PoolJob, RunPoolOptions } from "../../src/lib/utils/run-pool.js";

describe("runPool", () => {
  function makeJob<T>(fn: () => Promise<T>): PoolJob<T> {
    return { run: fn };
  }

  it("returns empty result for empty input", async () => {
    const result = await runPool([], { concurrency: 4 });
    expect(result.settled).toEqual([]);
    expect(result.effectiveConcurrency).toBe(0);
  });

  it("runs a single job and returns fulfilled result", async () => {
    const result = await runPool([makeJob(async () => 42)], { concurrency: 1 });
    expect(result.settled).toHaveLength(1);
    expect(result.settled[0]).toEqual({ status: "fulfilled", value: 42 });
  });

  it("runs multiple jobs and preserves output order", async () => {
    const order: number[] = [];
    const jobs = [
      makeJob(async () => { order.push(0); return "a"; }),
      makeJob(async () => { order.push(1); return "b"; }),
      makeJob(async () => { order.push(2); return "c"; }),
    ];
    const result = await runPool(jobs, { concurrency: 2 });
    expect(result.settled).toHaveLength(3);
    // Output order is always input order regardless of completion order
    expect(result.settled[0]).toMatchObject({ status: "fulfilled", value: "a" });
    expect(result.settled[1]).toMatchObject({ status: "fulfilled", value: "b" });
    expect(result.settled[2]).toMatchObject({ status: "fulfilled", value: "c" });
  });

  it("reports rejected result without aborting other jobs", async () => {
    const jobs = [
      makeJob(async () => "ok"),
      makeJob(async () => { throw new Error("fail"); }),
      makeJob(async () => "also ok"),
    ];
    const result = await runPool(jobs, { concurrency: 3 });
    expect(result.settled[0]).toMatchObject({ status: "fulfilled", value: "ok" });
    expect(result.settled[1]).toMatchObject({ status: "rejected" });
    expect((result.settled[1] as PromiseRejectedResult).reason).toBeInstanceOf(Error);
    expect(result.settled[2]).toMatchObject({ status: "fulfilled", value: "also ok" });
  });

  it("caps effectiveConcurrency to job count", async () => {
    const jobs = [makeJob(async () => 1), makeJob(async () => 2)];
    const result = await runPool(jobs, { concurrency: 100 });
    expect(result.effectiveConcurrency).toBe(2);
    expect(result.capped).toBe(true);
  });

  it("reports capped=false when concurrency is not reduced", async () => {
    const jobs = [makeJob(async () => 1), makeJob(async () => 2), makeJob(async () => 3)];
    const result = await runPool(jobs, { concurrency: 3 });
    expect(result.effectiveConcurrency).toBe(3);
    expect(result.capped).toBe(false);
  });

  it("calls onSettled for each completed job", async () => {
    const settled: Array<[number, string]> = [];
    const jobs = [
      makeJob(async () => "x"),
      makeJob(async () => "y"),
    ];
    await runPool(jobs, {
      concurrency: 2,
      onSettled: (idx, r) => {
        settled.push([idx, (r as PromiseFulfilledResult<string>).value ?? "err"]);
      },
    });
    expect(settled).toHaveLength(2);
    expect(settled.map(([i]) => i).sort()).toEqual([0, 1]);
  });

  it("respects concurrency=1 to serialize all jobs", async () => {
    const runOrder: number[] = [];
    const endOrder: number[] = [];
    const jobs = [0, 1, 2, 3].map((i) =>
      makeJob(async () => {
        runOrder.push(i);
        await new Promise((r) => setTimeout(r, 0));
        endOrder.push(i);
        return i;
      }),
    );
    await runPool(jobs, { concurrency: 1 });
    // With concurrency 1 all jobs run and end in order
    expect(runOrder).toEqual([0, 1, 2, 3]);
    expect(endOrder).toEqual([0, 1, 2, 3]);
  });

  it("clamps concurrency to minimum 1 even if 0 is passed", async () => {
    const jobs = [makeJob(async () => "done")];
    const result = await runPool(jobs, { concurrency: 0 });
    expect(result.effectiveConcurrency).toBe(1);
    expect(result.settled[0]).toMatchObject({ status: "fulfilled", value: "done" });
  });

  it("runs 10 jobs with concurrency 3 and returns all results", async () => {
    const jobs = Array.from({ length: 10 }, (_, i) => makeJob(async () => i * 2));
    const result = await runPool(jobs, { concurrency: 3 });
    expect(result.settled).toHaveLength(10);
    result.settled.forEach((r, i) => {
      expect(r).toMatchObject({ status: "fulfilled", value: i * 2 });
    });
  });
});
