# PRD: Standard CLI with Commander + Chalk + Ora

**Status**: Draft  
**Date**: 2026-05-01  
**Author**: Engineering  

---

## 1. Problem Statement

Every `llm-wiki` script (`aha-flush.ts`, `aha-lint.ts`, `query.ts`, etc.) currently parses arguments with hand-rolled loops over `process.argv`. This causes:

- **No auto-generated `--help`** — users have to read source to know available flags.
- **Inconsistent flag names** — some scripts use `--session`, others positional args.
- **Plain text output** — no colour or spinners. Long operations give no feedback.
- **No unified entry point** — users run separate `npm run wiki:*` scripts instead of one `wiki` command.

---

## 2. Goal

Replace all bespoke argument parsing with a unified **`wiki`** CLI using:

| Library | Role |
|---|---|
| **`commander`** | Argument parsing, sub-commands, auto `--help` |
| **`chalk`** | Coloured terminal output (success green, warn yellow, error red) |
| **`ora`** | Spinner + elapsed time for long-running operations |

---

## 3. Users

- **Developer** running wiki commands from the terminal.
- **AI agent** invoking scripts from `wrapper.ts` via `execScript` / `spawnDetached`.
- **CI pipeline** running `wiki lint --strict` as a quality gate.

---

## 4. Requirements

### 4.1 Unified Entry Point

| ID | Requirement |
|---|---|
| R1 | A single `wiki` binary (built to `dist/cli/main.js`) routes all sub-commands. |
| R2 | `npm run wiki` executes `node dist/cli/main.js`. |
| R3 | Every sub-command maps 1:1 to its existing underlying function (no logic changes). |
| R4 | `wiki --help` prints the full sub-command tree. |
| R5 | `wiki <command> --help` prints flags for that specific command. |

### 4.2 Argument Parsing (commander)

| ID | Requirement |
|---|---|
| R6 | All positional args and flags are declared via `commander` `.argument()` / `.option()`. |
| R7 | Invalid or missing required args print a usage error and exit `1` — no unhandled exceptions. |
| R8 | Flag names are standardised across all commands (see §6.2). |

### 4.3 Coloured Output (chalk)

| ID | Requirement |
|---|---|
| R9 | Success messages: `chalk.green("✓ …")` |
| R10 | Warning messages: `chalk.yellow("⚠ …")` |
| R11 | Error messages: `chalk.red("✗ …")` |
| R12 | Info/dim context (paths, counts): `chalk.dim("…")` |
| R13 | Chalk respects `NO_COLOR` and non-TTY environments (auto-disabled). |

### 4.4 Spinners (ora)

| ID | Requirement |
|---|---|
| R14 | `wiki flush`, `wiki compile`, `wiki init` show a spinner while running. |
| R15 | Spinner text updates when key pipeline steps complete (e.g. "Promoting 3 candidates…"). |
| R16 | Spinner stops with `.succeed()` or `.fail()` — never left dangling. |
| R17 | Spinner is suppressed when stdout is not a TTY (CI / non-interactive). |

### 4.5 Backwards Compatibility

| ID | Requirement |
|---|---|
| R18 | All existing `npm run wiki:*` script aliases continue to work (they simply call the same underlying module functions). |
| R19 | `wrapper.ts` uses `execScript` / `spawnDetached` pointing at `dist/scripts/*.js` — those files remain intact. |
| R20 | Slash commands in Copilot Chat (`/wiki-flush`, `/wiki-lint`, etc.) are unaffected. |

---

## 5. Non-Requirements

- **Interactive prompts** (`inquirer`, `prompts`) — not in scope for this phase.
- **Colour themes** or custom branding beyond the three-level severity scheme.
- **Windows ConPTY** compatibility — macOS / Linux only.

---

## 6. Technical Design

### 6.1 New Files

| File | Purpose |
|---|---|
| `src/cli/ui.ts` | Shared chalk/ora helpers exported for all commands |
| `src/cli/main.ts` | `commander` program definition — routes to existing lib functions |

### 6.2 Standardised Flag Names

| Flag | Commands | Meaning |
|---|---|---|
| `--session <id>` | `flush`, `auto-flush` | Target session ID |
| `--all` | `flush` | Process all sessions |
| `--promote` | `flush` | Promote eligible dry-run files |
| `--strict` | `lint` | Exit 1 on violations |
| `--fix-hot-tier` | `lint` | Run hot-tier demotion pass |
| `--max-hot <n>` | `lint` | Max files in hot tier (default: 20) |
| `--stdout` | `report` | Print to stdout instead of writing file |
| `--root` | `init` | Scaffold global treasure root |

### 6.3 `src/cli/ui.ts`

```typescript
import chalk from "chalk";
import ora, { type Ora } from "ora";

export const ok  = (msg: string) => chalk.green(`✓ ${msg}`);
export const warn = (msg: string) => chalk.yellow(`⚠ ${msg}`);
export const err  = (msg: string) => chalk.red(`✗ ${msg}`);
export const dim  = (msg: string) => chalk.dim(msg);

export function spin(text: string): Ora {
  return ora({ text, isSilent: !process.stdout.isTTY }).start();
}
```

### 6.4 `src/cli/main.ts` Structure

```typescript
import { Command } from "commander";
import { ok, err } from "./ui.js";
// ... individual command imports

const program = new Command("wiki")
  .version("0.1.0")
  .description("copilot-memory-wiki — local + global knowledge for coding agents");

program
  .command("flush")
  .description("Flush session buffer and promote eligible candidates")
  .option("--session <id>", "target session ID")
  .option("--all", "process all sessions")
  .option("--promote", "promote eligible dry-run files after flush")
  .action(flushCommand);

// ... remaining commands

program.parseAsync(process.argv);
```

---

## 7. Acceptance Criteria

| ID | Criterion |
|---|---|
| AC1 | `wiki --help` lists all sub-commands without error. |
| AC2 | `wiki flush --help` lists `--session`, `--all`, `--promote` with descriptions. |
| AC3 | `wiki lint` prints green `✓ knowledge/ clean` when there are no violations. |
| AC4 | `wiki lint --strict` exits `1` and prints red errors when violations exist. |
| AC5 | `wiki flush --session abc123 --promote` shows spinner, succeeds with green output. |
| AC6 | `wiki lint` with `NO_COLOR=1` produces plain text without ANSI codes. |
| AC7 | All existing `npm run wiki:*` aliases still resolve to their underlying functions. |

---

## 8. Milestones

| Phase | Deliverables |
|---|---|
| **P0** | Install `commander`, `chalk`, `ora` (resolve npm version issue first). |
| **P1** | `src/cli/ui.ts` with colour + spinner primitives. Unit tests for `ok/warn/err`. |
| **P2** | `src/cli/main.ts` routes `lint`, `report`, `learn`, `ingest`. Wire `npm run wiki`. |
| **P3** | `flush`, `compile`, `query` commands with spinners. |
| **P4** | `init` command wired to `src/lib/treasure-root.ts`. |
| **P5** | All existing script tests pass. Smoke test `wiki --help` exit code 0. |
