[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lib/knowledge-index](../README.md) / extractWikilinks

# Function: extractWikilinks()

> **extractWikilinks**(`text`): [`Wikilink`](../interfaces/Wikilink.md)[]

Extract `[[target]]` and `[[target|alias]]` references from arbitrary text.
Whitespace around the target / alias is trimmed; everything else is
preserved verbatim in `raw` for diagnostics.

## Parameters

### text

`string`

## Returns

[`Wikilink`](../interfaces/Wikilink.md)[]
