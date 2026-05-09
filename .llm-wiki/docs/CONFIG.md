# Configuration Reference

`copilot-memory-wiki` is configured by a `wiki.config.json` file in the wiki root (`.llm-wiki/`). All fields are optional — sensible defaults are applied when the file is absent or a section is omitted.

Run `wiki init` to generate a pre-filled `wiki.config.json` pointing at your treasure root.

---

## File Location

| Priority | Source |
|---|---|
| 1 | `WIKI_CONFIG` environment variable (absolute or relative path) |
| 2 | `<wikiRoot>/wiki.config.json` |
| 3 | Built-in defaults (see below) |

---

## Full Schema with Defaults

```jsonc
{
  // ── Flush ────────────────────────────────────────────────────────────────
  "flush": {
    // Automatically flush the session buffer when a session ends.
    // Set to false to require manual /wiki-flush invocations.
    "onSessionEnd": true,

    // Trigger a mid-session background flush after this many tool calls.
    // null disables the watermark. Useful for very long sessions.
    "watermarkToolCount": null
  },

  // ── Linker ───────────────────────────────────────────────────────────────
  "linker": {
    // Wikilink scoring strategies, applied in priority order.
    // "alias"         — exact slug / alias match         (score 88–96)
    // "co-occurrence" — Jaccard-like token overlap       (score ≤ 80)
    // "ner"           — Named Entity Recognition regex   (score 78)
    "strategies": ["alias", "co-occurrence"]
  },

  // ── Confirm ──────────────────────────────────────────────────────────────
  "confirm": {
    // Which model the AHA confirmation prompt targets.
    // "fixed"   — always use the model specified below
    // "session" — follow the user's current session model
    "modelStrategy": "fixed",
    "model": "gpt-4.1"
  },

  // ── Diagnostics ──────────────────────────────────────────────────────────
  "diagnostics": {
    // Where dispatcher / handler errors are reported.
    // "stderr" — one line to stderr (default)
    // "file"   — appended to daily/.diagnostics.jsonl
    // "both"   — stderr AND file
    "sink": "stderr"
  },

  // ── Root (Global Treasure) ───────────────────────────────────────────────
  "root": {
    // Absolute path to the global treasure root.
    // null means: use WIKI_TREASURE_ROOT env var, or ~/uV/treasure.
    "path": null,

    // Include the treasure root as a query fallback.
    "fallback": true
  },

  // ── Query ────────────────────────────────────────────────────────────────
  "query": {
    // Enable local-first → root fallback in wiki query.
    // Set to false to restrict queries to the local knowledge base only.
    "rootFallback": true,

    // Codebase tags used to filter root results.
    // [] means no filter — all root articles are eligible.
    // Reserved for future use; not applied in the current release.
    "rootFilter": []
  }
}
```

---

## Section Reference

### `flush`

| Field | Type | Default | Description |
|---|---|---|---|
| `onSessionEnd` | `boolean` | `true` | Run the AHA pipeline automatically on session end |
| `watermarkToolCount` | `number \| null` | `null` | Tool-call count that triggers a mid-session flush |

**Disabling automatic flush:**

```jsonc
{ "flush": { "onSessionEnd": false } }
```

**Enabling watermark flush every 50 tool calls:**

```jsonc
{ "flush": { "watermarkToolCount": 50 } }
```

---

### `linker`

| Field | Type | Default | Description |
|---|---|---|---|
| `strategies` | `("alias" \| "co-occurrence" \| "ner")[]` | `["alias", "co-occurrence"]` | Scoring strategies in priority order |

**Adding NER scoring:**

```jsonc
{ "linker": { "strategies": ["alias", "ner", "co-occurrence"] } }
```

**Strategy details:**

| Strategy | How it works | Score range |
|---|---|---|
| `alias` | Compares evidence text against article slugs and declared `aliases:` frontmatter | 88–96 |
| `co-occurrence` | Jaccard-like overlap between evidence tokens and slug tokens | ≤ 80 |
| `ner` | Regex-based Named Entity Recognition on camel-cased or hyphenated terms | 78 |

Score thresholds for link actions: `auto` ≥ 95, `auto-flag` ≥ 85, `review` ≥ 70.

---

### `confirm`

| Field | Type | Default | Description |
|---|---|---|---|
| `modelStrategy` | `"fixed" \| "session"` | `"fixed"` | How the model for confirmation prompts is selected |
| `model` | `string` | `"gpt-4.1"` | Model name when `modelStrategy` is `"fixed"` |

---

### `diagnostics`

| Field | Type | Default | Description |
|---|---|---|---|
| `sink` | `"stderr" \| "file" \| "both"` | `"stderr"` | Where dispatcher and handler errors are reported |

When `sink` is `"file"` or `"both"`, errors are appended to `daily/.diagnostics.jsonl`.

---

### `root`

Controls the global treasure root used by `wiki init --root` and as the query fallback.

| Field | Type | Default | Description |
|---|---|---|---|
| `path` | `string \| null` | `null` | Absolute path to the treasure root; `null` uses `WIKI_TREASURE_ROOT` env or `~/uV/treasure` |
| `fallback` | `boolean` | `true` | Include the treasure root in query fallback |

**Path resolution priority for treasure root:**

```
root.path in wiki.config.json
  └── WIKI_TREASURE_ROOT environment variable
        └── ~/uV/treasure (built-in default)
```

**Example — custom treasure location:**

```jsonc
{ "root": { "path": "/data/shared/treasure" } }
```

**Example — disable treasure root (local-only):**

```jsonc
{ "root": { "fallback": false } }
```

---

### `query`

| Field | Type | Default | Description |
|---|---|---|---|
| `rootFallback` | `boolean` | `true` | Fall back to the treasure root when the local index doesn't cover a query |
| `rootFilter` | `string[]` | `[]` | Codebase tags to filter treasure root results (reserved for future use) |

**Disabling root fallback for a specific codebase:**

```jsonc
{ "query": { "rootFallback": false } }
```

---

## Environment Variables

| Variable | Overrides | Example |
|---|---|---|
| `WIKI_ROOT` | Local wiki root path | `WIKI_ROOT=/projects/myapp/.llm-wiki wiki lint` |
| `WIKI_TREASURE_ROOT` | Treasure root path | `WIKI_TREASURE_ROOT=/data/treasure wiki init --root` |
| `WIKI_CONFIG` | Config file path | `WIKI_CONFIG=/etc/wiki.config.json wiki query "..."` |
| `NO_COLOR` | Disables ANSI colour output | `NO_COLOR=1 wiki lint --strict` |
| `WIKI_INVOKED_BY` | Internal recursion guard (`memory_flush`) | Set automatically by hooks |

---

## Validation

`loadConfig()` validates every field on load and throws with the offending file path and field name if a value fails. Common errors:

| Error message | Fix |
|---|---|
| `flush.onSessionEnd must be boolean` | Change to `true` or `false` |
| `linker.strategies contains unknown value "xyz"` | Use `"alias"`, `"co-occurrence"`, or `"ner"` |
| `query.rootFallback must be boolean` | Change to `true` or `false` |
| `query.rootFilter must be an array` | Change to `[]` or `["python", "fastapi"]` |
| `root.path must be a string or null` | Use an absolute path string or `null` |
| `diagnostics.sink must be one of stderr, file, both` | Use one of the three values |
