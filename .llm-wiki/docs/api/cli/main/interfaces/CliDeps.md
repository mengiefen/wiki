[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [cli/main](../README.md) / CliDeps

# Interface: CliDeps

All external functions that `buildProgram` calls.
Injected at runtime from real modules; replaced with vi.fn() in tests.

## Properties

### wikiRoot

> **wikiRoot**: `string`

***

### treasureRoot

> **treasureRoot**: `string`

***

### initLocal

> **initLocal**: (`wikiRoot`, `opts`) => [`InitLocalResult`](../../../scripts/wiki-init/interfaces/InitLocalResult.md)

Scaffold a local wiki root at `wikiRoot`.

#### Parameters

##### wikiRoot

`string`

Absolute path of the `.llm-wiki/` directory to initialise.

##### opts?

###### treasureRoot?

`string`

Path stored in the generated `wiki.config.json`.
  Defaults to [resolveTreasureRoot](../../../lib/treasure-root/functions/resolveTreasureRoot.md).

#### Returns

[`InitLocalResult`](../../../scripts/wiki-init/interfaces/InitLocalResult.md)

An [InitLocalResult](../../../scripts/wiki-init/interfaces/InitLocalResult.md) describing what was created.

#### Remarks

Creates the full `knowledge/` subdirectory tree, `inbox/`, `daily/`,
stub index files, and a `wiki.config.json` referencing the treasure root.
Idempotent — existing directories and files are left untouched.

***

### initRoot

> **initRoot**: (`treasureRoot`) => [`InitRootResult`](../../../scripts/wiki-init/interfaces/InitRootResult.md)

Scaffold the global treasure root at `treasureRoot`.

#### Parameters

##### treasureRoot

`string`

Absolute path to the treasure root directory.

#### Returns

[`InitRootResult`](../../../scripts/wiki-init/interfaces/InitRootResult.md)

An [InitRootResult](../../../scripts/wiki-init/interfaces/InitRootResult.md) describing what was created.

#### Remarks

Delegates directory creation and the `knowledge/index.md` stub to
[scaffoldTreasureRoot](../../../lib/treasure-root/functions/scaffoldTreasureRoot.md). Idempotent — never overwrites existing files.

***

### runStructuralLint

> **runStructuralLint**: (`wikiRoot`) => [`LintIssue`](../../../scripts/lint/interfaces/LintIssue.md)[]

Run the structural (free, offline) portion of the wiki health check.

Seven checks are performed:
  1. `index-exists`        — `knowledge/index.md` is present
  2. `agents-exists`       — `AGENTS.md` schema is present
  3. `frontmatter`         — every article begins with `---\n`
  4. `frontmatter-keys`    — frontmatter has required keys (title, sources)
  5. `frontmatter-duplicates` — no duplicate top-level YAML keys
  6. `wikilink-format`     — bodies use `[[basename]]`, not
                             `[[concepts/foo.md]]` and not markdown links
  7. `orphans`             — no compiled article is unreachable from index

#### Parameters

##### wikiRoot

`string`

#### Returns

[`LintIssue`](../../../scripts/lint/interfaces/LintIssue.md)[]

***

### runLlmContradictionLint

> **runLlmContradictionLint**: (`wikiRoot`, `runPrompt`) => `Promise`\<[`LintIssue`](../../../scripts/lint/interfaces/LintIssue.md)[]\>

The seventh, LLM-driven check: ask Copilot to flag any internal
contradictions between articles. Skipped when `--structural-only` is
passed.

#### Parameters

##### wikiRoot

`string`

##### runPrompt?

(`p`) => `Promise`\<`string`\>

#### Returns

`Promise`\<[`LintIssue`](../../../scripts/lint/interfaces/LintIssue.md)[]\>

***

### lintKnowledgeDir

> **lintKnowledgeDir**: (`wikiRoot`) => `Promise`\<[`KnowledgeLintError`](../../../lint/knowledge-lint/interfaces/KnowledgeLintError.md)[]\>

Walk `<wikiRoot>/knowledge/` recursively and lint every `.md` file.
Returns all lint errors across all files. Returns `[]` when the directory
does not exist.

#### Parameters

##### wikiRoot

`string`

#### Returns

`Promise`\<[`KnowledgeLintError`](../../../lint/knowledge-lint/interfaces/KnowledgeLintError.md)[]\>

***

### runCompile

> **runCompile**: (`options`) => `Promise`\<`void`\>

Compile changed daily logs into wiki articles by opening a headless Copilot
SDK session and asking it to synthesise the markdown.

Side-effects:
  - writes new/updated articles under `knowledge/`
  - writes `knowledge/index.md` and `knowledge/hot.md`
  - updates `scripts/state.json` (per-daily-log hash) and `.manifest.json`
    (per-article hash)
  - appends a build entry to `knowledge/log.md`

#### Parameters

##### options

[`RunCompileOptions`](../../../scripts/compile/interfaces/RunCompileOptions.md)

#### Returns

`Promise`\<`void`\>

***

### runIngest

> **runIngest**: (`options`) => `string`

Import an external markdown (or plain-text) file into the wiki inbox.

The file is copied into `.llm-wiki/inbox/<original-name>`, and a
`sources:` provenance frontmatter block is added at the top so the next
`compile` run can attribute extracted facts back to the original file.

Returns the absolute destination path.

#### Parameters

##### options

[`RunIngestOptions`](../../../scripts/ingest/interfaces/RunIngestOptions.md)

#### Returns

`string`

***

### runLearn

> **runLearn**: (`options`) => `string`

Append a single validated learning to `knowledge/learned/<area>.md`.

Implements the PRD §10.5 P0 "LEARNED.md / TELOS" pattern from
danielmiessler/PAI: a per-area, append-only quick-capture file with ISO
dates. Simpler than the full concept-article format — perfect for
recording validated insights mid-session without invoking the compiler.

Behaviour:
  - File is created on first call with a minimal frontmatter block
    (title, area, tags, created, updated) and an `## Entries` heading.
  - Subsequent calls append `- YYYY-MM-DD — <text>` and refresh the
    `updated:` frontmatter field.
  - The file is intentionally **not** considered a "knowledge article" by
    the linter (it lives outside `concepts/`, `connections/`, `qa/`).

#### Parameters

##### options

[`RunLearnOptions`](../../../scripts/learn/interfaces/RunLearnOptions.md)

#### Returns

`string`

absolute destination path

***

### runQueryMain

> **runQueryMain**: (`opts`) => `Promise`\<[`FallbackQueryResult`](../../../lib/multi-index/interfaces/FallbackQueryResult.md)\>

Unified query entry point used by the `wiki query` CLI command.

#### Parameters

##### opts

[`RunQueryMainOptions`](../../../scripts/query/interfaces/RunQueryMainOptions.md)

Query options.

#### Returns

`Promise`\<[`FallbackQueryResult`](../../../lib/multi-index/interfaces/FallbackQueryResult.md)\>

A [FallbackQueryResult](../../../lib/multi-index/interfaces/FallbackQueryResult.md) with the answer, tier, and formatted label.

#### Remarks

- **Local-only mode** (no `treasureRoot`): wraps [runQuery](../../../scripts/query/functions/runQuery.md) directly
  and returns `tier: "local"` for backward compatibility.
- **Fallback mode** (`treasureRoot` provided): delegates to
  [queryWithFallback](../../../lib/multi-index/functions/queryWithFallback.md), reading `rootFallback` and `rootFilter` from
  `wiki.config.json` via [loadConfig](../../../lib/config/functions/loadConfig.md).

***

### runFlush

> **runFlush**: (`options`) => `Promise`\<`void`\>

Run the headless extraction step for a single session transcript.

Opens a Copilot session via the SDK (through `runPrompt`), asks Copilot to
summarise the transcript, and appends the result to today's daily log with
a `sources:` provenance frontmatter block.

Honors the `WIKI_INVOKED_BY=memory_flush` env-var recursion guard.

#### Parameters

##### options

[`RunFlushOptions`](../../../scripts/flush/interfaces/RunFlushOptions.md)

#### Returns

`Promise`\<`void`\>

***

### runInboxFlush

> **runInboxFlush**: (`options`) => `Promise`\<`void`\>

Manual flush helper: read every text file in `inbox/` and append a single
daily-log block summarising them. Useful when the user has dropped files
in via `ingest.js` and wants them captured immediately without waiting
for the next session-end hook.

#### Parameters

##### options

###### wikiRoot

`string`

###### now?

`Date`

###### runPrompt?

(`p`) => `Promise`\<`string`\>

#### Returns

`Promise`\<`void`\>

***

### buildSpateReport

> **buildSpateReport**: (`wikiRoot`, `now`) => `Promise`\<[`SpateReport`](../../../reports/spate/interfaces/SpateReport.md)\>

Build a SPATE (Session Progress And Type Evidence) report for a given date.

Reads:
  - `knowledge/` for entry counts, type/lifecycle breakdown, lint violations.
  - `_dryrun/<YYYY-MM-DD>/` for candidate files written today.

No LLM call. Pure file-system reads.

#### Parameters

##### wikiRoot

`string`

##### now

`Date`

#### Returns

`Promise`\<[`SpateReport`](../../../reports/spate/interfaces/SpateReport.md)\>

***

### renderSpateReport

> **renderSpateReport**: (`report`) => `string`

Render a `SpateReport` as a human-readable markdown string.

#### Parameters

##### report

[`SpateReport`](../../../reports/spate/interfaces/SpateReport.md)

#### Returns

`string`
