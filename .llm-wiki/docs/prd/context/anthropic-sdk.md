# Context7 Raw Docs: /anthropics/anthropic-sdk-typescript
**Topic queried:** TypeScript messages create client initialization apiKey timeout error handling max_tokens
**Source:** https://github.com/anthropics/anthropic-sdk-typescript

---

### Initialize Anthropic Client

```typescript
import Anthropic from '@anthropic-ai/sdk';

// Using environment variable (recommended)
const client = new Anthropic();

// Or explicitly providing the API key
const client = new Anthropic({
  apiKey: 'your-api-key-here',
});
```

### Send a Message (single round-trip)

```typescript
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({
  apiKey: process.env['ANTHROPIC_API_KEY'], // default, can be omitted
});

const message = await client.messages.create({
  max_tokens: 1024,
  messages: [{ role: 'user', content: 'Hello, Claude' }],
  model: 'claude-opus-4-6',
});

console.log(message.content);
// Output: [{ type: 'text', text: '...' }]
// Access text: message.content[0].text
```

### Error Handling

```typescript
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

try {
  const message = await client.messages.create({
    model: 'claude-sonnet-4-5-20250929',
    max_tokens: 1024,
    messages: [{ role: 'user', content: 'Hello!' }],
  });
  console.log(message.content);
} catch (error) {
  if (error instanceof Anthropic.APIError) {
    console.log('Status:', error.status);
    console.log('Message:', error.message);

    if (error instanceof Anthropic.RateLimitError) {
      console.log('Rate limited - please retry after a delay');
    } else if (error instanceof Anthropic.AuthenticationError) {
      console.log('Invalid API key');
    } else if (error instanceof Anthropic.BadRequestError) {
      console.log('Invalid request parameters');
    }
  } else {
    throw error;
  }
}
```

### Key differences from OpenAI SDK
- `max_tokens` is **required** (not optional)
- Response text is at `message.content[0].text` (not `choices[0].message.content`)
- Environment variable is `ANTHROPIC_API_KEY`


---

## Streaming

```typescript
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

const stream = client.messages
  .stream({
    model: 'claude-sonnet-4-5-20250929',
    max_tokens: 1024,
    messages: [{ role: 'user', content: 'Write a short poem about the ocean.' }],
  })
  .on('text', (text) => process.stdout.write(text))   // incremental text chunk
  .on('message', (_msg) => {});                        // full final message

const finalMessage = await stream.finalMessage();
// finalMessage.usage.input_tokens + finalMessage.usage.output_tokens
```

`stream` is a `MessageStream` — event emitter + async iterator + helpers.  
Use `stream.finalMessage()` to await the complete result (analogous to OpenAI's `finalContent()`).

---

## Error Handling

```typescript
import Anthropic from '@anthropic-ai/sdk';

try {
  await client.messages.create({ model: 'claude-sonnet-4-5-20250929', max_tokens: 1024, messages: [{ role: 'user', content: 'Hello!' }] });
} catch (error) {
  if (error instanceof Anthropic.APIError) {
    console.log('Status:', error.status);
    console.log('Message:', error.message);
    // headers is now a Web Headers instance (not plain object)

    if (error instanceof Anthropic.RateLimitError)      { /* 429 */ }
    if (error instanceof Anthropic.AuthenticationError) { /* 401 */ }
    if (error instanceof Anthropic.BadRequestError)     { /* 400 */ }
  }
}
```

⚠️ `max_tokens` is **required** for every `messages.create()` call — missing it throws `BadRequestError`.  
⚠️ Response text is at `message.content[0].text`, not `choices[0].message.content`.

---

## List Available Models

```typescript
const models = await client.models.list();
for await (const model of models) {
  console.log(`${model.id}: ${model.display_name}`);
}

// Retrieve a specific model
const info = await client.models.retrieve('claude-sonnet-4-5-20250929');
console.log(info.id, info.created_at);
```
