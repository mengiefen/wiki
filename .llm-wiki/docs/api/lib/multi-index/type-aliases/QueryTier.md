[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lib/multi-index](../README.md) / QueryTier

# Type Alias: QueryTier

> **QueryTier** = `"local"` \| `"root"` \| `"none"`

Which knowledge tier answered the query.

- `"local"` — answer came from the codebase's own `knowledge/` index.
- `"root"` — answer came from the global treasure root (fallback).
- `"none"` — neither tier covered the question.
