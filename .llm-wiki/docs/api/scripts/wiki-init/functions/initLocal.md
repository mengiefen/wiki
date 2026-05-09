[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/wiki-init](../README.md) / initLocal

# Function: initLocal()

> **initLocal**(`wikiRoot`, `opts?`): [`InitLocalResult`](../interfaces/InitLocalResult.md)

Scaffold a local wiki root at `wikiRoot`.

## Parameters

### wikiRoot

`string`

Absolute path of the `.llm-wiki/` directory to initialise.

### opts?

#### treasureRoot?

`string`

Path stored in the generated `wiki.config.json`.
  Defaults to [resolveTreasureRoot](../../../lib/treasure-root/functions/resolveTreasureRoot.md).

## Returns

[`InitLocalResult`](../interfaces/InitLocalResult.md)

An [InitLocalResult](../interfaces/InitLocalResult.md) describing what was created.

## Remarks

Creates the full `knowledge/` subdirectory tree, `inbox/`, `daily/`,
stub index files, and a `wiki.config.json` referencing the treasure root.
Idempotent — existing directories and files are left untouched.
