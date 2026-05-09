# Context7 Raw Docs: /openai/openai-node
**Topic queried:** TypeScript chat completions client initialization baseURL timeout error handling
**Versions available:** v4_104_0, v5_19_1, v5_22_1, v6_1_0
**Source:** https://github.com/openai/openai-node

---

### Initialize OpenAI Node.js Client

```typescript
import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env['OPENAI_API_KEY'], // This is the default and can be omitted
});
```

### Chat Completions (single round-trip)

```ts
import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env['OPENAI_API_KEY'],
});

const completion = await client.chat.completions.create({
  model: 'gpt-5.2',
  messages: [
    { role: 'user', content: 'Are semicolons optional in JavaScript?' },
  ],
});

console.log(completion.choices[0].message.content);
```

### Configure Request Timeouts

```ts
// Configure the default for all requests:
const client = new OpenAI({
  timeout: 20 * 1000, // 20 seconds (default is 10 minutes)
});

// Override per-request:
await client.chat.completions.create(
  { messages: [{ role: 'user', content: '...' }], model: 'gpt-5.2' },
  { timeout: 5 * 1000 },
);
```

### Custom baseURL (for local servers, proxies, Azure)

```typescript
const client = new OpenAI({
  baseURL: 'http://localhost:11434/v1/', // Ollama, llama.cpp, etc.
  apiKey: 'placeholder',               // required by SDK, ignored by local servers
  timeout: 300_000,
});
```

### Azure OpenAI

```typescript
import { AzureOpenAI } from 'openai';
import { getBearerTokenProvider, DefaultAzureCredential } from '@azure/identity';

const openai = new AzureOpenAI({
  azureADTokenProvider: getBearerTokenProvider(
    new DefaultAzureCredential(),
    'https://cognitiveservices.azure.com/.default',
  ),
  apiVersion: '2024-10-01-preview',
});

const result = await openai.chat.completions.create({
  model: 'gpt-4o',
  messages: [{ role: 'user', content: 'Say hello!' }],
});

console.log(result.choices[0]!.message?.content);
```

### Streaming

```typescript
const stream = await client.chat.completions.create({
  model: 'gpt-4o',
  messages: [{ role: 'user', content: 'Say this is a test' }],
  stream: true,
});

for await (const chunk of stream) {
  process.stdout.write(chunk.choices[0]?.delta?.content || '');
}
```


---

## Streaming

```typescript
// Raw async iterator (memory-efficient, no accumulation)
const stream = await client.chat.completions.create({
  model: 'gpt-4o',
  messages: [{ role: 'user', content: 'Say this is a test' }],
  stream: true,
});
for await (const chunk of stream) {
  process.stdout.write(chunk.choices[0]?.delta?.content || '');
}

// Stream helper (.stream()) — event-driven, accumulates final content
const runner = client.chat.completions
  .stream({ model: 'gpt-4o', messages: [{ role: 'user', content: 'Hello!' }] })
  .on('content', (delta, _snapshot) => process.stdout.write(delta));
const finalContent = await runner.finalContent();
```

Stream events: `content`, `message`, `error`.  
`finalContent()` waits for completion and returns the full assembled string.

---

## Error Handling

```typescript
import OpenAI from 'openai';

try {
  await client.chat.completions.create({ model: 'gpt-4o', messages: [{ role: 'user', content: 'Hello' }] });
} catch (err) {
  if (err instanceof OpenAI.APIError) {
    console.log(err.status);    // HTTP status code, e.g. 429
    console.log(err.message);   // human-readable message
    console.log(err.code);      // API error code string
    console.log(err.type);      // error type
    // err.request_id for support tickets
    // err.headers for response headers
  }
}
```

Error class hierarchy (all extend `OpenAI.APIError`):

| Class | HTTP status |
|-------|------------|
| `BadRequestError` | 400 |
| `AuthenticationError` | 401 |
| `PermissionDeniedError` | 403 |
| `NotFoundError` | 404 |
| `UnprocessableEntityError` | 422 |
| `RateLimitError` | 429 |
| `InternalServerError` | 500+ |
| `APIConnectionError` | network / timeout |
| `APIConnectionTimeoutError` | timeout specifically |

---

## Retries & Timeouts

```typescript
// Global defaults
const client = new OpenAI({
  maxRetries: 2,           // default; retries on 429, 5xx, network errors
  timeout: 10 * 60 * 1000, // 10 minutes default
});

// Per-request override
await client.chat.completions.create(
  { model: 'gpt-4o', messages: [{ role: 'user', content: 'Hello' }] },
  { maxRetries: 5, timeout: 30_000 }
);
```

---

## List Available Models

```typescript
const models = await client.models.list();
// models is an AsyncIterable<Model> (auto-paginated)
for await (const model of models) {
  console.log(model.id, model.owned_by);
}
```
