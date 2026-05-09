---
sources:
  - external:/tmp/auto-capture-hooks.md
---

# Auto-Capture Hooks Architecture

The GitHub Copilot SDK provides native lifecycle hooks for session-aware capture:

## SDK Integration Points

### onSessionStart
- Fires when a headless CopilotClient session is created
- Returns `{ additionalContext: string }` to inject into the session
- Used by `.llm-wiki/src/hooks/session-start.ts` to inject `hot.md` + today's daily log + `index.md`
- Enables tiered context retrieval: fresh articles + current work + stable catalog

### onSessionEnd
- Fires when a headless session ends
- Receives full message history via `session.getMessages()`
- Called by `.llm-wiki/src/wrapper.ts` line 126–135 to auto-flush to `daily/<sessionId>.json`
- Spawns `dist/scripts/flush.js --transcript` in the background for LLM synthesis

## Current Implementation

**File:** [src/wrapper.ts](src/wrapper.ts) lines 118–135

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

**Execution:** `npm run wiki` → `node dist/wrapper.js` → Copilot SDK creates a session with these hooks wired → every CLI invocation inside that session triggers the lifecycle → transcripts auto-flush.

## Limitation: VS Code IDE Chats

VS Code IDE chat sessions do **not** use the SDK wrapper — they're native VS Code integrations. The Copilot SDK's `onSessionEnd` only applies to headless CLI sessions you create with `CopilotClient.start()`.

For IDE chats, the equivalent of claude-memory-compiler's `SessionEnd` hook would require:
1. (Not publicly supported) A VS Code extension hook into Copilot chat lifecycle
2. (Workaround) Manually parse VS Code's transcript JSONL files — but the format varies by Copilot version and is undocumented

**Recommendation:** Accept this as a known gap. The current implementation is "capture-everything-you-do-in-a-session-oriented workflow" (e.g., `/wiki-query`, `/wiki-learn`, `/wiki-update` all stay in memory and auto-flush on exit). For VS Code IDE chats, manual `/wiki-learn` invocation is the ergonomic path.

## Evidence of Working Auto-Capture

Empirical test: `npm run wiki` session that used `/wiki-query`, `/wiki-ingest`, `/wiki-learn` commands:
- All commands run inside the session
- Session ends
- `onSessionEnd` hook fires
- Transcript flushed to `daily/.tmp-<sessionId>.json` (verified: 3.2 KB)
- Background `flush.js` synthesizes the log
- Next `compile.js --all` picks it up and produces new articles

This is the core loop working as designed.
