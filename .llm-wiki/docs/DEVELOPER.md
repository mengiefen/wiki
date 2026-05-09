# Developer Guide

Technical reference for contributing to or extending `copilot-memory-wiki`.

---

## Prerequisites

- Node.js ≥ 22 (ESM native)
- npm ≥ 10

---

## Setup

```bash
cd .llm-wiki
npm install       # installs all deps including devDeps
npm run build     # tsc -p tsconfig.json → dist/
npm test          # vitest run (381 tests, ~3 s)
npm run docs      # typedoc → docs/api/ (125 pages)
```

TypeScript target: `ES2022`, module system: `NodeNext`. All imports use `.js` extensions at the source level per Node ESM rules.

**Optional dependency — `better-sqlite3`:**

Session persistence uses `better-sqlite3` as an optional native addon. It is
listed under `optionalDependencies` in `package.json`. If the native build
fails (e.g. wrong Node.js ABI), all session APIs silently no-op via the
`hasSqlite()` guard in `src/lib/utils/sqlite-loader.ts`. No feature regression.

To verify the module loaded correctly:

```bash
node -e "require('better-sqlite3'); console.log('ok')"
```

---

## Project Structure

```
src/
├── wrapper.ts              # SDK integration; buildSessionConfig(deps)
├── cli/
│   ├── main.ts             # Commander CLI; buildProgram(CliDeps)
│   └── ui.ts               # chalk/ora helpers: ok/warn/err/dim/spin
├── capture/
│   ├── buffer.ts           # appendBuffer() — write events to .session-buffers/
│   ├── buffer-read.ts      # readBuffer(), listSessions()
│   ├── classify.ts         # classify(buffer): Mode
│   ├── aha-detect.ts       # detect(buffer, mode): AhaCandidate[]
│   ├── pipeline.ts         # runAhaPipeline() — full dry-run orchestrator
│   ├── pid.ts              # mintPid() — deterministic candidate ID
│   ├── watermark.ts        # readToolCount / bumpToolCount / resetToolCount
│   └── dryrun-writer.ts    # writeDryRun() — write _dryrun/<date>/ files
├── compile/
│   ├── linker.ts           # scoreCandidates(), decideLink()
│   └── promoter.ts         # promoteDryRunFile(), promoteSession()
├── lint/
│   ├── knowledge-lint.ts   # lintKnowledgeFile(), lintKnowledgeDir()
│   ├── hot-tier.ts         # manageHotTier()
│   └── citations.ts        # validateCitations()
├── reports/
│   └── spate.ts            # buildSpateReport(), renderSpateReport()
├── scripts/                # CLI entry-points (each exports main() + core fns)
│   ├── wiki-init.ts        # initLocal(), initRoot()
│   ├── query.ts            # runQuery(), runQueryMain()
│   ├── flush.ts            # runFlush(), runInboxFlush()
│   ├── compile.ts          # runCompile()
│   ├── learn.ts            # runLearn()
│   ├── ingest.ts           # runIngest()
│   ├── lint.ts             # runStructuralLint(), runLlmContradictionLint()
│   ├── aha-flush.ts        # AHA session buffer flush + promotion
│   ├── aha-lint.ts         # Wrapper around knowledge-lint + hot-tier
│   ├── aha-report.ts       # SPATE report CLI entry
│   └── session-end.ts      # Session-end hook dispatcher
└── lib/                    # Pure, dependency-free utilities
    ├── config.ts           # WikiConfig, loadConfig()
    ├── multi-index.ts      # queryWithFallback(), isLikelyHit()
    ├── treasure-root.ts    # resolveTreasureRoot(), scaffoldTreasureRoot()
    ├── knowledge-index.ts  # buildKnowledgeIndex(), extractWikilinks()
    ├── wiki-root.ts        # resolveWikiRoot()
    ├── provenance.ts       # addProvenance(), parseProvenance()
    ├── copilot.ts          # runHeadlessPrompt()
    ├── diagnostics.ts      # writeDiagnostic()
    ├── manifest.ts         # knowledge manifest helpers
    ├── hook-events.ts      # SDK event type definitions
    ├── compile-session.ts  # ICompileSession, startCompileSession(), readResumeSnapshot()
    └── utils/
        ├── truncate.ts         # capBytes() — hard-cap strings to N bytes
        ├── query.ts            # buildQuery() — BM25-style query builder
        ├── chunker.ts          # chunkText() — sentence-aware text splitter
        ├── run-pool.ts         # RunPool — in-flight-capped async worker pool
        ├── auto-memory.ts      # searchAutoMemory() — scan CLAUDE.md, AGENTS.md, etc.
        ├── sqlite-loader.ts    # hasSqlite(), loadDatabase() — optional better-sqlite3 loader
        ├── session-db.ts       # WikiSessionDB — SQLite event store
        └── session-snapshot.ts # buildResumeSnapshot() — XML snapshot builder
```

---

## Design Principles

### 1. Pure functions over classes

Every module exports plain functions and interfaces. No classes, no singletons. Side effects are injected via options parameters.

### 2. Explicit dependency injection

All external dependencies (filesystem, LLM, process spawn) are injected:

```typescript
// Bad: implicit filesystem dependency
function runFlush() { readFileSync(…) }

// Good: path injected by caller
function runFlush(opts: RunFlushOptions) { readFileSync(opts.transcriptPath) }
```

This pattern applies from `wrapper.ts` (which injects `WrapperDeps`) down to individual scripts (which accept `RunXxxOptions`).

### 3. CLI separated from logic

`src/cli/main.ts` contains **zero business logic**. It parses arguments and delegates to the same functions that the individual `dist/scripts/*.js` files use. The `buildProgram(deps: CliDeps)` factory accepts injected dependencies, making every command dispatch testable with `vi.fn()` stubs.

### 4. Test-friendly by default

Every `RunXxxOptions` interface includes optional overrides for:
- `runPrompt` — replace the real Copilot SDK client with a stub
- `now` — control timestamps in tests
- `loadConfigFn` — provide config without writing files

---

## Testing

### Running tests

```bash
npm test                          # full suite, fast (~3 s)
npx vitest run tests/cli-ui.test.ts   # single file
npx vitest                        # watch mode
```

### Test structure

All test files are in `tests/`. Naming convention: `<source-module>.test.ts`.

| Category | Files | What they test |
|---|---|---|
| Unit — capture | `buffer.test.ts`, `aha-detect.test.ts`, `classify.test.ts`, … | Pure pipeline functions in isolation |
| Unit — compile | `linker.test.ts`, `promoter.test.ts` | Scoring and promotion logic |
| Unit — lint | `knowledge-lint.test.ts`, `knowledge-lint-global-scope.test.ts`, `hot-tier.test.ts`, `citations.test.ts` | All lint rules |
| Unit — lib | `config.test.ts`, `knowledge-index.test.ts`, `treasure-root.test.ts`, `multi-index.test.ts` | Shared utilities |
| Unit — scripts | `query.test.ts`, `query-main.test.ts`, `wiki-init.test.ts`, `flush-sdk.test.ts`, … | Script functions |
| CLI integration | `cli-ui.test.ts`, `cli-main.test.ts` | chalk output, Commander dispatch, child-process help |
| Hook integration | `dispatch.test.ts`, `handler-*.test.ts`, `wrapper.test.ts` | SDK hook wiring |
| Session persistence | `utils/session-db.test.ts`, `utils/session-snapshot.test.ts`, `compile-session.test.ts` | SQLite event store, XML snapshot builder, compile facade |

### Test conventions

**Injecting stubs for LLM calls:**

```typescript
const result = await runQuery({
  question: "ports-first",
  wikiRoot: wiki,
  runPrompt: async () => "Ports-first separates domain from I/O.",
});
```

**Injecting config without files:**

```typescript
const result = await runQueryMain({
  question: "anything",
  localWikiRoot: wiki,
  treasureRoot: root,
  loadConfigFn: () => ({ ...DEFAULT_CONFIG, query: { rootFallback: false, rootFilter: [] } }),
});
```

**Testing CLI dispatch with `buildProgram`:**

```typescript
const deps = makeDeps({ runLearn: vi.fn().mockReturnValue("/tmp/out.md") });
await buildProgram(deps).parseAsync(["node", "wiki", "learn", "react", "hooks are pure"]);
expect(deps.runLearn).toHaveBeenCalledWith(
  expect.objectContaining({ area: "react", text: "hooks are pure" }),
);
```

**Testing compiled output (dist-level) via child process:**

```typescript
execFileSync(process.execPath, [CLI, "--help"], { encoding: "utf8" });
```

Use child-process tests when you want to catch ESM `require()` bugs, Commander registration errors, or exit-code behaviour that only manifests in a real process.

**Testing session persistence with an in-memory database:**

Session persistence tests use `":memory:"` as the database path so no files
are created and tests are fast and isolated:

```typescript
import { hasSqlite, loadDatabase } from "../src/lib/utils/sqlite-loader.js";
import { WikiSessionDB } from "../src/lib/utils/session-db.js";

const SKIP = !hasSqlite();

it("stores events", { skip: SKIP }, () => {
  const db = new WikiSessionDB(":memory:");
  const sid = db.ensureSession("/project/foo");
  db.addEvent(sid, { type: "article_write", category: "article", data: "auth.md", priority: 2 });
  const events = db.getEvents(sid);
  expect(events).toHaveLength(1);
  db.close();
});
```

Tests that require `better-sqlite3` guard themselves with `{ skip: SKIP }` so
the suite passes cleanly on machines where the native module is unavailable.

---

## Smoke Tests

End-to-end tests that build the project, run the vitest suite, then exercise the compiled `dist/` output:

| Script | Coverage |
|---|---|
| `smoke-p1.sh` | AHA pipeline dry-run, quality gate |
| `smoke-p2.sh` | Buffer read/write, watermark |
| `smoke-p3.sh` | Promoter gates |
| `smoke-p4.sh` | Compile + linker strategies |
| `smoke-p5.sh` | SPATE report |
| `smoke-p6.sh` | Dispatch + NER + hot-tier |
| `smoke-p7.sh` | CLI (wiki init/query/lint), two-tier knowledge, scope:global gate |

Run all smoke tests sequentially:

```bash
cd .llm-wiki
for s in smoke-p*.sh; do bash "$s" || break; done
```

---

## API Documentation

The API reference is generated from TSDoc comments using TypeDoc:

```bash
npm run docs        # writes to docs/api/
```

Configuration: `typedoc.json`. The output is Markdown (via `typedoc-plugin-markdown`), browsable in any Markdown viewer or Obsidian.

### TSDoc conventions used in this project

```typescript
/**
 * One-line summary sentence.
 *
 * @param name - Parameter description.
 * @returns What the function returns.
 * @throws {Error} When and why it throws.
 *
 * @remarks
 * Longer explanation, caveats, or design notes.
 *
 * @example
 * ```ts
 * const result = await queryWithFallback({ … });
 * ```
 *
 * @see {@link relatedFunction} for related behaviour.
 */
```

---

## Adding a New Script

1. Create `src/scripts/my-command.ts` exporting:
   - `RunMyCommandOptions` interface
   - `runMyCommand(opts: RunMyCommandOptions): Promise<void>` (pure function)
   - `main(): void | Promise<void>` (CLI entry)
   - `if (import.meta.url === \`file://${process.argv[1]}\`) { main(); }`

2. Add TSDoc comments to all exports.

3. Add `"wiki:my-command": "node dist/scripts/my-command.js"` to `package.json` scripts.

4. Add the command to `src/cli/main.ts`:
   - Import `runMyCommand`
   - Add to `CliDeps` interface
   - Wire in `buildProgram()`
   - Add to `realDeps`

5. Write tests:
   - `tests/my-command.test.ts` — unit tests for `runMyCommand`
   - Extend `tests/cli-main.test.ts` — add to `makeDeps()` + dispatch test

6. Update `typedoc.json` to include the new entry point.

---

## Adding a New Lint Rule

1. Add the rule name to `LintRule` in `src/lint/knowledge-lint.ts`.
2. Implement the check in `lintKnowledgeFile()`.
3. Export any new thresholds as named constants.
4. Add tests to `tests/knowledge-lint-*.test.ts`.
5. Update [Knowledge Format](KNOWLEDGE-FORMAT.md) and [CLI Reference](CLI.md) docs.

---

## Release Checklist

- [ ] `npx tsc -p tsconfig.json --noEmit` — no type errors
- [ ] `npm test` — all tests pass
- [ ] `bash smoke-p7.sh` — all smoke checks pass
- [ ] `npm run docs` — TypeDoc regenerated with no errors
- [ ] `ARCHITECTURE.md`, `USER_GUIDE.md`, `CLI.md`, `CONFIG.md` updated if behaviour changed
- [ ] `wiki.config.example.json` updated if schema changed
