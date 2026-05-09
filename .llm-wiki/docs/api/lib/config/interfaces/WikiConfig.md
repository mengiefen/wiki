[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lib/config](../README.md) / WikiConfig

# Interface: WikiConfig

Wiki configuration schema.

All four open questions are addressed as configurable behaviour with
conservative defaults. Override via `<wikiRoot>/wiki.config.json` or by
pointing `WIKI_CONFIG` (or the `configPath` option) at an alternate file.

## Properties

### flush

> **flush**: `object`

#### onSessionEnd

> **onSessionEnd**: `boolean`

Trigger a flush on sessionEnd.

#### watermarkToolCount

> **watermarkToolCount**: `number` \| `null`

Trigger an additional background flush after this many tool entries
within a single session. `null` disables the watermark. Useful for
very long sessions to keep the buffer bounded.

***

### linker

> **linker**: `object`

#### strategies

> **strategies**: [`LinkerStrategy`](../type-aliases/LinkerStrategy.md)[]

Strategies the linker may apply, in priority order. NER is opt-in
because alias + co-occurrence remain the conservative defaults.

***

### confirm

> **confirm**: `object`

#### modelStrategy

> **modelStrategy**: `"fixed"` \| `"session"`

Which model the aha-confirmation prompt should target.

- "fixed": always use `model` (cheap & deterministic, default).
- "session": follow the user's current session model (no override).

#### model

> **model**: `string`

Model name when `modelStrategy === "fixed"`.

***

### diagnostics

> **diagnostics**: `object`

#### sink

> **sink**: `"stderr"` \| `"file"` \| `"both"`

Where dispatcher / handler errors are written.
- "stderr" (default): one line to stderr; lost on restart.
- "file": appended to `<wikiRoot>/daily/.diagnostics.jsonl`, lint-checkable.
- "both": stderr AND file.

***

### root

> **root**: `object`

#### path

> **path**: `string` \| `null`

Path to the global treasure root.
`null` means "use WIKI_TREASURE_ROOT env var or ~/uV/treasure" (default).

#### fallback

> **fallback**: `boolean`

Enable root fallback in wiki-query. Default: true.

***

### query

> **query**: `object`

#### rootFallback

> **rootFallback**: `boolean`

Enable root fallback in /wiki-query. Default: true.

#### rootFilter

> **rootFilter**: `string`[]

Codebase tags used to filter root results.
Empty array means no filter (all root articles are eligible).
