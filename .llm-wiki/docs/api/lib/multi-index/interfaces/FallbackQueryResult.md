[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lib/multi-index](../README.md) / FallbackQueryResult

# Interface: FallbackQueryResult

The structured result returned by [queryWithFallback](../functions/queryWithFallback.md).

## Properties

### answer

> **answer**: `string`

Raw LLM answer text, or `""` when `tier` is `"none"`.

***

### tier

> **tier**: [`QueryTier`](../type-aliases/QueryTier.md)

Which knowledge tier answered the query.

***

### formatted

> **formatted**: `string`

Human-readable, label-prefixed string ready to write to stdout.

- `"[local] <answer>"` — answered locally.
- `"[root] <answer>"` — answered from the treasure root.
- [NOT\_FOUND\_MESSAGE](../variables/NOT_FOUND_MESSAGE.md) — neither tier answered.
