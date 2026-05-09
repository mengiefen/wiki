[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [lib/config](../README.md) / loadConfig

# Function: loadConfig()

> **loadConfig**(`wikiRoot`, `options?`): [`WikiConfig`](../interfaces/WikiConfig.md)

Read `<wikiRoot>/wiki.config.json` (or the override) and return a fully
populated, validated config. Missing keys fall back to DEFAULT_CONFIG.

Throws with the offending file path if the JSON is malformed or any value
fails validation.

## Parameters

### wikiRoot

`string`

### options?

[`LoadConfigOptions`](../interfaces/LoadConfigOptions.md) = `{}`

## Returns

[`WikiConfig`](../interfaces/WikiConfig.md)
