# Context7 Raw Docs: /llmstxt/ollama_llms_txt
**Topic queried:** TypeScript JavaScript chat POST stream false response content
**Source:** https://docs.ollama.com/api/chat

---

### POST /api/chat — Non-streaming (TypeScript)

```typescript
const response = await fetch('http://localhost:11434/api/chat', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: 'llama3.2',
    messages: [{ role: 'user', content: prompt }],
    stream: false,   // REQUIRED for single blocking response; default is true (streaming)
  }),
  signal: AbortSignal.timeout(timeoutMs),
});

const data = await response.json();
// data.message.content is the response text
```

### Request Body

```json
{
  "model": "gemma3",
  "messages": [
    { "role": "user", "content": "why is the sky blue?" }
  ],
  "stream": false
}
```

### Response Shape (stream: false)

```json
{
  "model": "gemma3",
  "created_at": "2025-10-17T23:14:07.414671Z",
  "message": {
    "role": "assistant",
    "content": "Hello! How can I help you today?"
  },
  "done": true,
  "done_reason": "stop",
  "total_duration": 174560334,
  "load_duration": 101397084,
  "prompt_eval_count": 11,
  "prompt_eval_duration": 13074791,
  "eval_count": 18,
  "eval_duration": 52479709
}
```

**Access text:** `data.message.content`

### Parameters
- `model` (string) **Required** — model name e.g. `"llama3.2"`, `"mistral"`, `"gemma3"`
- `messages` (array) **Required** — `[{ role: "user"|"assistant"|"system", content: string }]`
- `stream` (boolean) Optional — defaults to `true`; **must set `false`** for single response
- `format` (string|object) Optional — `"json"` or JSON schema for structured output
- `options` (object) Optional — model-specific parameters (temperature, etc.)
- `think` (boolean|string) Optional — enable thinking traces (`true` or `"high"/"medium"/"low"`)

### OpenAI-compatible endpoint (alternative)

Ollama also exposes `/v1/chat/completions`. Use the `openai` npm package with:

```typescript
import OpenAI from 'openai';
const client = new OpenAI({
  baseURL: 'http://localhost:11434/v1/',
  apiKey: 'ollama', // required but ignored
});
```


---

## Streaming (REST fetch)

```typescript
// stream: true → NDJSON lines arrive as they are generated
const response = await fetch(`${baseUrl}/api/chat`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: 'llama3.2',
    messages: [{ role: 'user', content: 'Why is the sky blue?' }],
    stream: true,
  }),
});

const reader = response.body!.getReader();
const decoder = new TextDecoder();
while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  const lines = decoder.decode(value).split('\n').filter(Boolean);
  for (const line of lines) {
    const chunk = JSON.parse(line) as { message: { content: string }; done: boolean; error?: string };
    if (chunk.error) throw new Error(chunk.error);
    process.stdout.write(chunk.message.content);
    if (chunk.done) break;
  }
}
```

⚠️ Mid-stream errors arrive as a JSON object with an `error` field inside the NDJSON stream.  
The HTTP status code will already be `200` by the time the error appears — always check each chunk for `.error`.

---

## Error Handling

Non-streaming errors are plain HTTP error status codes with a JSON body:

```typescript
if (!response.ok) {
  const body = await response.json() as { error: string };
  throw new Error(`Ollama ${response.status}: ${body.error}`);
}
```

Mid-stream error format (arrives as a regular NDJSON chunk):

```json
{"error":"an error was encountered while running the model"}
```

---

## List Available Models

```typescript
// GET /api/tags
const res = await fetch(`${baseUrl}/api/tags`);
const { models } = await res.json() as {
  models: Array<{
    name: string;
    model: string;
    modified_at: string;
    size: number;
    details: { format: string; family: string; parameter_size: string; quantization_level: string };
  }>;
};
models.forEach(m => console.log(m.name, m.details.parameter_size));
```

---

## OpenAI-compat Endpoint (alternative)

Ollama also exposes an OpenAI-compatible API at `/v1/`:

```
POST http://localhost:11434/v1/chat/completions
```

This means `OpenAIProvider` with `baseURL: 'http://localhost:11434/v1'` and no apiKey also works for Ollama.  
`OllamaProvider` uses the native `/api/chat` endpoint (no extra npm dep, full control).
