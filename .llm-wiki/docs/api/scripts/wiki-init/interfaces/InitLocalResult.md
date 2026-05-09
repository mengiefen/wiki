[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/wiki-init](../README.md) / InitLocalResult

# Interface: InitLocalResult

Return value of [initLocal](../functions/initLocal.md).

## Properties

### wikiRoot

> **wikiRoot**: `string`

The wiki root that was scaffolded (the `.llm-wiki/` directory).

***

### dirsCreated

> **dirsCreated**: `string`[]

Directories that did not exist and were newly created.

***

### configCreated

> **configCreated**: `boolean`

`true` when `wiki.config.json` was written for the first time.
