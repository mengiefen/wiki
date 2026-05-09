[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/lint](../README.md) / runLlmContradictionLint

# Function: runLlmContradictionLint()

> **runLlmContradictionLint**(`wikiRoot`, `runPrompt?`): `Promise`\<[`LintIssue`](../interfaces/LintIssue.md)[]\>

The seventh, LLM-driven check: ask Copilot to flag any internal
contradictions between articles. Skipped when `--structural-only` is
passed.

## Parameters

### wikiRoot

`string`

### runPrompt?

(`p`) => `Promise`\<`string`\>

## Returns

`Promise`\<[`LintIssue`](../interfaces/LintIssue.md)[]\>
