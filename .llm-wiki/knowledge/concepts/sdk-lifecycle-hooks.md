---
title: SDK Lifecycle Hooks for Context Injection
tags:
  - sdk
  - architecture
  - session-management
  - context-injection
sources:
  - inbox/auto-capture-hooks.md
  - daily/2026-04-30.md
  - inbox/obsidian-setup.md
  - inbox/react-context-api.md
  - inbox/react-query-v5.md
  - inbox/wiki-implementation.md
created: 2026-04-30
updated: 2026-04-30
---

## Overview

The GitHub Copilot SDK provides native lifecycle hooks (`onSessionStart`, `onSessionEnd`) for session-aware capture and context injection in headless CLI mode. These hooks enable automated provenance chain synthesis and tiered context retrieval without manual invocation.

## Key Points

- `onSessionStart` fires when a headless `CopilotClient` session is created; returns `{ additionalContext: string }` injected into the session
- `onSessionEnd` fires when a session ends; receives full message history for background processing
- Tiered context injection: `hot.md` (frequent articles) + today's daily log + stable `index.md` provides hierarchical relevance
- Lifecycle hooks only apply to headless SDK sessions created via `CopilotClient.start()`; VS Code IDE chat sessions do not use the wrapper
- Auto-flush spawns detached subprocess for background synthesis; decouples LLM work from session lifecycle
- Slash-command CLI tools (`learn`, `ingest`, `lint`, `flush`, `compile`, `query`) are pure-CLI and safe to invoke outside wrapper sessions

## Details

### Implementation: wrapper.ts
The wrapper wires hooks into SDK session config:

```typescript
hooks: {
  onSessionStart: async () => {
    const additionalContext = readContext({ wikiRoot, now: now() });
    if (!additionalContext) return;
    return { additionalContext };
  },
  onSessionEnd: async (_input, invocation) => {
    const messages = await deps.getMessages();
    const transcriptPath = join(wikiRoot, "daily", `.tmp-${invocation.sessionId}.json`);
    deps.writeTranscript(transcriptPath, messages);
    deps.spawn(
      "node",
      [join(wikiRoot, "dist/scripts/flush.js"), "--transcript", transcriptPath],
      { WIKI_INVOKED_BY: "memory_flush" },
    );
  },
}
```

Execution flow: `npm run wiki` → `node dist/wrapper.js` → Copilot SDK creates session with hooks → every CLI invocation triggers lifecycle → transcripts auto-flush on exit.

### Execution: Session Lifecycle
When a headless session runs:
1. `onSessionStart` builds context blob from hot/today/index
2. CLI commands execute within the session (e.g., `/wiki-query`, `/wiki-learn`)
3. `onSessionEnd` hooks; messages fetched from session history
4. Detached `flush.js` spawned in background for LLM synthesis
5. Synthesized daily log persisted; next `compile.js --all` picks it up

### Known Limitation: VS Code IDE Chat
VS Code Copilot Chat uses native IDE integrations, not the SDK wrapper. `onSessionEnd` does not fire for IDE sessions. Workaround: manually invoke `/wiki-learn` or `/wiki-ingest` commands from within IDE chat for capture.

## Timeline

- **2026-04-30:** Documented SDK hook architecture. Verified end-to-end: 3.2 KB transcript captured → flushed → synthesized → compiled into concept articles. Identified VS Code IDE Chat as known gap; auto-flush only works in standalone `npm run wiki` sessions.

## Related

- [[provenance-chain]]
- [[llm-wiki-architecture]]
- [[article-conventions]]
