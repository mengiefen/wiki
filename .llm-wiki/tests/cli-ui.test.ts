import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

// ---------------------------------------------------------------------------
// The module under test is imported directly (vitest transforms TS on the fly).
// chalk.level is 0 in non-TTY environments so output is plain text here — we
// test symbols and message inclusion without relying on ANSI codes.
// ---------------------------------------------------------------------------

import { ok, warn, err, dim, spin } from "../src/cli/ui.js";

// ---------------------------------------------------------------------------
// ok
// ---------------------------------------------------------------------------

describe("ok", () => {
  it("returns a string", () => {
    expect(typeof ok("saved")).toBe("string");
  });

  it("includes the ✓ tick symbol", () => {
    expect(ok("saved")).toContain("✓");
  });

  it("includes the message", () => {
    expect(ok("knowledge/ clean")).toContain("knowledge/ clean");
  });

  it("tick comes before the message", () => {
    const out = ok("done");
    expect(out.indexOf("✓")).toBeLessThan(out.indexOf("done"));
  });
});

// ---------------------------------------------------------------------------
// warn
// ---------------------------------------------------------------------------

describe("warn", () => {
  it("returns a string", () => {
    expect(typeof warn("drift")).toBe("string");
  });

  it("includes the ⚠ symbol", () => {
    expect(warn("high drift")).toContain("⚠");
  });

  it("includes the message", () => {
    expect(warn("high drift")).toContain("high drift");
  });

  it("symbol comes before the message", () => {
    const out = warn("high drift");
    expect(out.indexOf("⚠")).toBeLessThan(out.indexOf("high drift"));
  });
});

// ---------------------------------------------------------------------------
// err
// ---------------------------------------------------------------------------

describe("err", () => {
  it("returns a string", () => {
    expect(typeof err("failed")).toBe("string");
  });

  it("includes the ✗ symbol", () => {
    expect(err("bad provenance")).toContain("✗");
  });

  it("includes the message", () => {
    expect(err("bad provenance")).toContain("bad provenance");
  });

  it("symbol comes before the message", () => {
    const out = err("bad provenance");
    expect(out.indexOf("✗")).toBeLessThan(out.indexOf("bad provenance"));
  });
});

// ---------------------------------------------------------------------------
// dim
// ---------------------------------------------------------------------------

describe("dim", () => {
  it("returns a string", () => {
    expect(typeof dim("path/to/file")).toBe("string");
  });

  it("includes the message unchanged", () => {
    expect(dim("path/to/file")).toContain("path/to/file");
  });
});

// ---------------------------------------------------------------------------
// spin
// ---------------------------------------------------------------------------

describe("spin", () => {
  it("returns an object with start / succeed / fail / stop / warn methods", () => {
    const s = spin("loading…");
    expect(typeof s.start).toBe("function");
    expect(typeof s.succeed).toBe("function");
    expect(typeof s.fail).toBe("function");
    expect(typeof s.stop).toBe("function");
    expect(typeof s.warn).toBe("function");
    s.stop();
  });

  it("does not throw when started and stopped in non-TTY", () => {
    expect(() => {
      spin("loading…").start().stop();
    }).not.toThrow();
  });

  it("does not throw when calling succeed()", () => {
    expect(() => {
      spin("saving…").succeed("done");
    }).not.toThrow();
  });

  it("does not throw when calling fail()", () => {
    expect(() => {
      spin("saving…").fail("oops");
    }).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// NO_COLOR — integration (child process)
// Verifies that output contains no ANSI escape sequences when NO_COLOR=1.
// ---------------------------------------------------------------------------

describe("NO_COLOR environment variable", () => {
  /**
   * Run a snippet that imports the *built* ui.js and calls ok/warn/err.
   * With NO_COLOR=1 chalk always returns plain text regardless of TTY level.
   */
  it("ok/warn/err produce no ANSI codes when NO_COLOR=1", () => {
    const snippet = [
      `import { ok, warn, err } from "./dist/cli/ui.js";`,
      `const out = [ok("saved"), warn("drift"), err("failed")].join("\\n");`,
      // ANSI escape sequences start with ESC (\x1b)
      `if (/\\x1b/.test(out)) { process.stderr.write(out); process.exit(1); }`,
      `process.stdout.write(out + "\\n");`,
    ].join("\n");

    const result = execFileSync(process.execPath, ["--input-type=module", "--eval", snippet], {
      cwd: join(import.meta.dirname, ".."),
      env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: undefined as unknown as string },
      encoding: "utf8",
    });

    // Plain symbols present
    expect(result).toContain("✓ saved");
    expect(result).toContain("⚠ drift");
    expect(result).toContain("✗ failed");
    // No ANSI codes
    expect(result).not.toMatch(/\x1b\[/);
  });
});
