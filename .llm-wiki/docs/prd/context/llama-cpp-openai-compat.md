# Context: llama.cpp Server — OpenAI-Compatible Endpoint
**Source:** Derived from /openai/openai-node docs + Ollama OpenAI-compat pattern
**File used in:** `.llm-wiki/src/lib/providers/llama-cpp-provider.ts`

---

## Overview

`llama-server` (the llama.cpp HTTP server) exposes an OpenAI-compatible REST API at `/v1/`.
The `LlamaCppProvider` reuses the `openai` npm package with a custom `baseURL`.
No extra npm package is needed beyond `openai`.

## Starting llama-server

```sh
./llama-server -m /path/to/model.gguf --port 8080 --host 0.0.0.0
# with context size:
./llama-server -m model.gguf --port 8080 -c 4096
```

Default endpoint: `http://localhost:8080/v1`

## TypeScript usage (same openai package, custom baseURL)

```typescript
import OpenAI from 'openai';

const client = new OpenAI({
  baseURL: 'http://localhost:8080/v1',
  apiKey: 'llama-cpp',   // required by SDK constructor, ignored by server
  timeout: 300_000,
});

const completion = await client.chat.completions.create({
  model: 'local',  // llama-server ignores this; uses the loaded model
  messages: [{ role: 'user', content: prompt }],
});

const text = completion.choices[0].message.content ?? '';
```

## Key differences vs OpenAI API

| Feature        | OpenAI                       | llama.cpp                          |
|----------------|------------------------------|------------------------------------|
| `apiKey`       | Required for billing         | Required by SDK, ignored by server |
| `model` param  | Routes to specific model     | Ignored — uses loaded model        |
| `baseURL`      | `https://api.openai.com/v1`  | `http://localhost:PORT/v1`         |

## Implementation note

`LlamaCppProvider` is `OpenAIProvider` with:
- `baseURL` from `config.llm.baseUrl` (required; no default)
- `apiKey = "llama-cpp"` (placeholder)
- `model = config.llm.model ?? "local"`

See `docs/prd/context/openai-node-sdk.md` for the full OpenAI SDK reference.


---

## Streaming (via OpenAI SDK)

Since `LlamaCppProvider` delegates to `OpenAIProvider`, all OpenAI streaming patterns apply:

```typescript
const client = new OpenAI({
  baseURL: 'http://localhost:8080/v1',
  apiKey: 'llama-cpp',  // required by SDK, ignored by server
});

const stream = await client.chat.completions.create({
  model: 'local',   // llama-server ignores the model field
  messages: [{ role: 'user', content: 'Hello!' }],
  stream: true,
});
for await (const chunk of stream) {
  process.stdout.write(chunk.choices[0]?.delta?.content || '');
}
```

---

## Error Handling

Errors surface as `OpenAI.APIError` subclasses (same as `OpenAIProvider`).  
`APIConnectionError` is most common when the server is not running.

```typescript
try {
  await provider.complete('Hello');
} catch (err) {
  if (err instanceof OpenAI.APIConnectionError) {
    console.error('llama-server not running at', baseURL);
  }
}
```

---

## Server Startup Reference

```bash
# Start llama.cpp OpenAI-compat server
./llama-server -m ./models/llama-3.2-1b.gguf --port 8080

# Verify it's up
curl http://localhost:8080/v1/models
```

Response shape from `/v1/models`:

```json
{ "object": "list", "data": [{ "id": "local", "object": "model", "owned_by": "llamacpp" }] }
```

---

## Config in `wiki.config.json`

```json
{ "llm": { "provider": "llama_cpp", "baseUrl": "http://localhost:8080" } }
```

`model` and `apiKey` are optional — server ignores both.
