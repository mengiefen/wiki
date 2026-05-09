[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/compile](../README.md) / runCompile

# Function: runCompile()

> **runCompile**(`options`): `Promise`\<`void`\>

Compile changed daily logs into wiki articles by opening a headless Copilot
SDK session and asking it to synthesise the markdown.

Side-effects:
  - writes new/updated articles under `knowledge/`
  - writes `knowledge/index.md` and `knowledge/hot.md`
  - updates `scripts/state.json` (per-daily-log hash) and `.manifest.json`
    (per-article hash)
  - appends a build entry to `knowledge/log.md`

## Parameters

### options

[`RunCompileOptions`](../interfaces/RunCompileOptions.md)

## Returns

`Promise`\<`void`\>
