[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/wiki-init](../README.md) / initRoot

# Function: initRoot()

> **initRoot**(`treasureRoot`): [`InitRootResult`](../interfaces/InitRootResult.md)

Scaffold the global treasure root at `treasureRoot`.

## Parameters

### treasureRoot

`string`

Absolute path to the treasure root directory.

## Returns

[`InitRootResult`](../interfaces/InitRootResult.md)

An [InitRootResult](../interfaces/InitRootResult.md) describing what was created.

## Remarks

Delegates directory creation and the `knowledge/index.md` stub to
[scaffoldTreasureRoot](../../../lib/treasure-root/functions/scaffoldTreasureRoot.md). Idempotent — never overwrites existing files.
