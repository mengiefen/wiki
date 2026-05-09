[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lib/treasure-root](../README.md) / resolveTreasureRoot

# Function: resolveTreasureRoot()

> **resolveTreasureRoot**(`override?`): `string`

Resolve the absolute path of the global treasure root.

## Parameters

### override?

`string`

Explicit path that takes priority over everything else.
  Supports `~` expansion.

## Returns

`string`

Absolute path to the treasure root directory.

## Remarks

Resolution priority:
1. `override` argument (if provided)
2. `WIKI_TREASURE_ROOT` environment variable
3. [DEFAULT\_TREASURE\_ROOT](../variables/DEFAULT_TREASURE_ROOT.md) (`~/uV/treasure`)
