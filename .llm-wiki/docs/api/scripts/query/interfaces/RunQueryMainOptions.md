[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [scripts/query](../README.md) / RunQueryMainOptions

# Interface: RunQueryMainOptions

Options for [runQueryMain](../functions/runQueryMain.md).

## Properties

### question

> **question**: `string`

The natural-language question to answer.

***

### localWikiRoot

> **localWikiRoot**: `string`

Absolute path to the local codebase wiki root.

***

### treasureRoot?

> `optional` **treasureRoot?**: `string`

When provided, enables local-first → root-fallback mode.
When absent, queries only `localWikiRoot`.

***

### runPrompt?

> `optional` **runPrompt?**: (`prompt`) => `Promise`\<`string`\>

Headless prompt runner. Defaults to the real Copilot SDK client.

#### Parameters

##### prompt

`string`

#### Returns

`Promise`\<`string`\>

***

### isHit?

> `optional` **isHit?**: (`answer`) => `boolean`

Hit-detector override forwarded to [queryWithFallback](../../../lib/multi-index/functions/queryWithFallback.md).
Inject in tests for determinism.

#### Parameters

##### answer

`string`

#### Returns

`boolean`

***

### loadConfigFn?

> `optional` **loadConfigFn?**: (`wikiRoot`) => [`WikiConfig`](../../../lib/config/interfaces/WikiConfig.md)

Injectable config loader.

Defaults to [loadConfig](../../../lib/config/functions/loadConfig.md) (reads `<localWikiRoot>/wiki.config.json`).
Inject a stub in tests to control `rootFallback` without writing files:
```ts
loadConfigFn: () => ({ ...DEFAULT_CONFIG, query: { rootFallback: false, rootFilter: [] } })
```

#### Parameters

##### wikiRoot

`string`

#### Returns

[`WikiConfig`](../../../lib/config/interfaces/WikiConfig.md)
