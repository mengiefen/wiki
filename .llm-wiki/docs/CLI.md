# CLI Reference

`copilot-memory-wiki` ships a unified `wiki` command built with [Commander](https://github.com/tj/commander.js).

```
wiki <command> [options]
```

Run `wiki --help` or `wiki <command> --help` for inline help at any time.

---

## Global Options

| Flag | Description |
|---|---|
| `-V, --version` | Print the version number |
| `-h, --help` | Show help for the program or a sub-command |

---

## Commands

### `wiki init`

Scaffold a new local wiki root (`.llm-wiki/`) in the current directory.

```bash
wiki init
```

**What it creates:**

```
.llm-wiki/
├── knowledge/
│   ├── concepts/      decisions/     patterns/
│   ├── pitfalls/      learned/       connections/
│   ├── qa/
│   ├── index.md       # stub
│   ├── hot.md         # stub
│   └── log.md         # stub
├── inbox/
├── daily/
└── wiki.config.json   # pre-filled with treasure root path
```

`wiki.config.json` is written with `root.path` set to the resolved treasure root and `root.fallback: true`. It is **never overwritten** if it already exists.

**Options:**

| Flag | Description |
|---|---|
| `--root` | Scaffold the global treasure root (`~/uV/treasure/`) instead of a local wiki |

**Examples:**

```bash
# Initialise a local wiki in the current codebase
cd /projects/myapp && wiki init

# Initialise (or refresh) the global treasure root
wiki init --root

# Use a custom treasure root location
WIKI_TREASURE_ROOT=/data/treasure wiki init --root
```

**Idempotent:** safe to run multiple times. Existing directories and files are never modified.

---

### `wiki query`

Search the knowledge base. Queries the local wiki first; falls back to the global treasure root when the local index doesn't cover the question.

```bash
wiki query "<question>"
```

**Arguments:**

| Argument | Required | Description |
|---|---|---|
| `<question>` | ✓ | Natural-language question to answer |

**Options:**

| Flag | Description |
|---|---|
| `--file-back` | Persist the Q&A pair as `knowledge/qa/<slug>.md` |

**Output:**

```
[local] Ports-first design separates domain logic from I/O adapters.
[root]  Frozen dataclasses are immutable by default in Python 3.10+.
not found in local or root knowledge
```

The `[local]` / `[root]` prefix shows which tier answered. The root fallback can be disabled in `wiki.config.json`:

```jsonc
{ "query": { "rootFallback": false } }
```

**Examples:**

```bash
wiki query "what is ports-first design?"
wiki query "how do frozen dataclasses work?" --file-back
```

---

### `wiki flush`

Flush a session transcript or inbox directory into the daily log.

```bash
wiki flush --transcript <path>
wiki flush --inbox
```

**Options:**

| Flag | Description |
|---|---|
| `--transcript <path>` | Path to the session transcript file to flush |
| `--inbox` | Flush all files currently in `inbox/` |

**Examples:**

```bash
wiki flush --transcript /tmp/session-abc123.md
wiki flush --inbox
```

> **Note:** For automatic session-buffer flushing (the AHA pipeline), the SDK
> uses `aha-flush.js` internally via `wiki:aha-flush`. This command handles
> manual transcript → daily-log conversion.

---

### `wiki lint`

Run knowledge-base quality checks.

```bash
wiki lint [--structural-only] [--strict]
```

**Checks performed:**

| Check | Rule | Applies to |
|---|---|---|
| `index-exists` | `knowledge/index.md` is present | Always |
| `agents-exists` | `AGENTS.md` is present | Always |
| `frontmatter` | Articles have a YAML frontmatter block | All articles |
| `frontmatter-keys` | `title:` and `sources:` are present | All articles |
| `wikilink-format` | No `.md` suffixes in `[[wikilinks]]` | All articles |
| `orphans` | Every article is referenced from `index.md` | All articles |
| `invalid-type` | `type` ∈ `{concept,decision,pattern,pitfall}` | All articles |
| `invalid-lifecycle` | `lifecycle` ∈ `{draft,active,archived}` | All articles |
| `provenance-drift` | Drift ≤ **40%** for `scope: local` | Articles with provenance block |
| `global-scope-drift` | Drift ≤ **20%** for `scope: global` | `scope: global` articles |
| `contradiction` | LLM cross-checks articles for contradictions | (skipped with `--structural-only`) |

**Options:**

| Flag | Description |
|---|---|
| `--structural-only` | Skip the LLM contradiction check (faster, no API call) |
| `--strict` | Exit with code `1` when any violations are found |

**Exit codes:**

| Code | Meaning |
|---|---|
| `0` | All checks passed (or violations present but `--strict` not given) |
| `1` | `--strict` and at least one violation found |

**Examples:**

```bash
wiki lint                          # show violations, exit 0 always
wiki lint --strict                 # exit 1 if any violation
wiki lint --structural-only        # fast check, no LLM call
wiki lint --structural-only --strict   # CI gate without LLM dependency
```

---

### `wiki report`

Print today's SPATE knowledge summary.

```bash
wiki report [--stdout]
```

**Options:**

| Flag | Description |
|---|---|
| `--stdout` | Print the Markdown report to stdout instead of writing a file |

**File output** (default): `daily/<YYYY-MM-DD>-spate.md`

**Report sections:** session count, knowledge entry totals by type, lint violations, hot-tier status, AHA candidates promoted today.

---

### `wiki learn`

Append a validated learning to the appropriate topic file.

```bash
wiki learn <area> <text>
```

**Arguments:**

| Argument | Required | Description |
|---|---|---|
| `<area>` | ✓ | Topic area, e.g. `react`, `testing`, `architecture` |
| `<text>` | ✓ | The learning text to record |

**Target file:** `knowledge/learned/<area>.md` (created if absent).

**Example:**

```bash
wiki learn react "useEffect cleanup prevents memory leaks in strict mode"
wiki learn architecture "ports-first keeps the domain layer free of I/O deps"
```

---

### `wiki ingest`

Import an external Markdown file into the inbox.

```bash
wiki ingest <path>
```

**Arguments:**

| Argument | Required | Description |
|---|---|---|
| `<path>` | ✓ | Path to the Markdown file to import |

The file is copied into `inbox/` for inclusion in the next `wiki compile` run.

---

### `wiki compile`

Compile pending daily logs and inbox files into knowledge articles.

```bash
wiki compile [--all] [--resume]
```

**Options:**

| Flag | Description |
|---|---|
| `--all` | Process all daily logs, not just today's |
| `--resume` | Print the current compile resume snapshot to stdout and exit (does not run compile) |

**Session persistence:**

Every compile run records its progress to `.llm-wiki-session.db`. If the run
is interrupted (context compaction, crash, SIGKILL), the session stays open.
The next compile run picks it up automatically — no manual intervention needed.

Use `--resume` to inspect or manually inject the snapshot:

```bash
# Print the XML snapshot of the last (possibly incomplete) compile session
wiki compile --resume

# Pipe into clipboard for manual injection
wiki compile --resume | pbcopy
```

The resume snapshot is also injected automatically by the Copilot, Gemini CLI,
and Claude Code providers when `wikiRoot` is set in the provider options. See
[Session Persistence](SESSION-PERSISTENCE.md) for full details.

---

## npm Scripts

All commands are also available as `npm run` aliases from inside `.llm-wiki/`:

| Script | Equivalent |
|---|---|
| `npm run wiki` | `wiki` (entry point) |
| `npm run wiki:aha-flush` | `node dist/scripts/aha-flush.js` |
| `npm run wiki:flush` | `node dist/scripts/flush.js` |
| `npm run wiki:compile` | `node dist/scripts/compile.js` |
| `npm run wiki:query` | `node dist/scripts/query.js` |
| `npm run wiki:lint` | `node dist/scripts/lint.js` |
| `npm run wiki:ingest` | `node dist/scripts/ingest.js` |
| `npm run wiki:learn` | `node dist/scripts/learn.js` |

---

## Slash Commands (Copilot Chat)

All commands are also available as slash commands inside GitHub Copilot Chat. See [User Guide](USER_GUIDE.md#slash-commands) for full details.

| Slash command | CLI equivalent |
|---|---|
| `/wiki-flush` | `wiki flush --transcript <current-session>` |
| `/wiki-lint` | `wiki lint --structural-only` |
| `/wiki-report` | `wiki report --stdout` |
| `/wiki-query <term>` | `wiki query "<term>"` |
| `/wiki-learn <area> <text>` | `wiki learn <area> <text>` |
| `/wiki-ingest <path>` | `wiki ingest <path>` |
| `/wiki-update` | `wiki compile` |
