[**copilot-memory-wiki v0.1.0**](../../../README.md)

***

[copilot-memory-wiki](../../../README.md) / [cli/ui](../README.md) / spin

# Function: spin()

> **spin**(`text`): [`Ora`](https://github.com/sindresorhus/ora#api)

Create and **immediately start** an ora spinner.

## Parameters

### text

`string`

Initial spinner label shown next to the animation.

## Returns

[`Ora`](https://github.com/sindresorhus/ora#api)

A started [Ora](https://github.com/sindresorhus/ora#api) instance. Call `.succeed()`, `.fail()`, or
  `.stop()` when the operation completes.

## Remarks

The spinner is automatically silenced (`isSilent: true`) when
`process.stdout.isTTY` is falsy — e.g. in CI pipelines or when piping
output. This prevents garbled non-interactive output.

## Example

```ts
const s = spin("Flushing session…");
try {
  await flush();
  s.succeed(ok("flushed"));
} catch (e) {
  s.fail(err(String(e)));
}
```
