/**
 * src/cli/ui.ts
 *
 * Shared chalk + ora helpers for all wiki CLI commands.
 *
 * @remarks
 * All colour functions automatically degrade to plain text when:
 * - `NO_COLOR=1` is set in the environment
 * - stdout is not a TTY (e.g. CI pipelines, piped output)
 *
 * The spinner is silenced in the same non-interactive contexts so that
 * CI logs stay clean and parseable.
 *
 * @example
 * ```ts
 * import { ok, warn, err, spin } from "./ui.js";
 *
 * const s = spin("Compiling knowledge…");
 * try {
 *   await runCompile();
 *   s.succeed(ok("compile complete"));
 * } catch (e) {
 *   s.fail(err(String(e)));
 * }
 * ```
 */

import chalk from "chalk";
import ora, { type Ora } from "ora";

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------

/**
 * Format a success message with a green ✓ prefix.
 *
 * @param msg - The message text to display.
 * @returns The formatted string (ANSI green in TTY; plain text otherwise).
 *
 * @example `ok("knowledge/ clean")` → `"✓ knowledge/ clean"`
 */
export function ok(msg: string): string {
  return chalk.green(`✓ ${msg}`);
}

/**
 * Format a warning message with a yellow ⚠ prefix.
 *
 * @param msg - The message text to display.
 * @returns The formatted string (ANSI yellow in TTY; plain text otherwise).
 *
 * @example `warn("high drift")` → `"⚠ high drift"`
 */
export function warn(msg: string): string {
  return chalk.yellow(`⚠ ${msg}`);
}

/**
 * Format an error message with a red ✗ prefix.
 *
 * @param msg - The message text to display.
 * @returns The formatted string (ANSI red in TTY; plain text otherwise).
 *
 * @example `err("compile failed")` → `"✗ compile failed"`
 */
export function err(msg: string): string {
  return chalk.red(`✗ ${msg}`);
}

/**
 * Format contextual information (paths, counts) with a dim/grey style.
 *
 * @param msg - The contextual text (e.g. a file path or count).
 * @returns The formatted string (ANSI dim in TTY; plain text otherwise).
 */
export function dim(msg: string): string {
  return chalk.dim(msg);
}

// ---------------------------------------------------------------------------
// Spinner
// ---------------------------------------------------------------------------

/**
 * Create and **immediately start** an ora spinner.
 *
 * @param text - Initial spinner label shown next to the animation.
 * @returns A started {@link Ora} instance. Call `.succeed()`, `.fail()`, or
 *   `.stop()` when the operation completes.
 *
 * @remarks
 * The spinner is automatically silenced (`isSilent: true`) when
 * `process.stdout.isTTY` is falsy — e.g. in CI pipelines or when piping
 * output. This prevents garbled non-interactive output.
 *
 * @example
 * ```ts
 * const s = spin("Flushing session…");
 * try {
 *   await flush();
 *   s.succeed(ok("flushed"));
 * } catch (e) {
 *   s.fail(err(String(e)));
 * }
 * ```
 */
export function spin(text: string): Ora {
  return ora({ text, isSilent: !process.stdout.isTTY }).start();
}
