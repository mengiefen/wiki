[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lib/treasure-root](../README.md) / scaffoldTreasureRoot

# Function: scaffoldTreasureRoot()

> **scaffoldTreasureRoot**(`treasureRoot`): `void`

Scaffold the treasure root directory structure.

## Parameters

### treasureRoot

`string`

Absolute path where the treasure root should be created.

## Returns

`void`

## Remarks

Creates the following layout (idempotent — safe to call on an existing root):
```
<root>/
├── knowledge/
│   ├── concepts/
│   ├── decisions/
│   ├── patterns/
│   ├── pitfalls/
│   ├── learned/
│   └── index.md   (stub; never overwritten)
```
