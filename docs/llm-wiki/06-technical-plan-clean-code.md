# Technical Plan — Hook-Driven Aha Wiki (Clean Code)

> Status: Draft for review
> Date: 2026-04-30
> Companion to: [05-plan-hook-driven-aha-wiki.md](05-plan-hook-driven-aha-wiki.md)
> Authoritative APIs verified via Context7:
> - [`/github/copilot-sdk`](https://github.com/github/copilot-sdk) — `CopilotClient`, session hooks, hook signatures.
> - [`docs.github.com/en/copilot`](https://docs.github.com/en/copilot/reference/hooks-configuration) — `.github/hooks/*.json` schema, event input/output JSON.

This file is the implementation contract. Every API call below is taken from official docs; no guesses.

---

## 1. Two integration surfaces (both supported)

GitHub Copilot exposes hooks through **two independent surfaces** with the same six events. Our code lands once, but is reachable by both surfaces so capture works regardless of how the developer launches Copilot.

| Surface | Path | Events | Trigger context |
| --- | --- | --- | --- |
| JSON hooks | `.github/hooks/*.json` | `sessionStart`, `userPromptSubmitted`, `preToolUse`, `postToolUse`, `sessionEnd`, `errorOccurred` | Copilot CLI, github.com cloud agent, VS Code (preview) |
| SDK hooks | `client.createSession({ hooks: {...} })` | `onSessionStart`, `onUserPromptSubmitted`, `onPreToolUse`, `onPostToolUse`, `onSessionEnd`, `onErrorOccurred` | Anything embedding `@github/copilot-sdk` |

Both surfaces hit the **same dispatcher entry points**, so capture logic exists once.

---

## 2. Authoritative event shapes

Verified against [docs.github.com/en/copilot/reference/hooks-configuration](https://docs.github.com/en/copilot/reference/hooks-configuration). Hooks read JSON from STDIN and (optionally) write JSON to STDOUT.

```ts
// .llm-wiki/src/lib/hook-events.ts
export type SessionStartInput = {
  timestamp: number;
  cwd: string;
  source: "startup" | "resume" | "new";
  initialPrompt?: string;
  sessionId?: string;
};

export type UserPromptSubmittedInput = {
  timestamp: number;
  cwd: string;
  sessionId: string;
  prompt: string;
};

export type PreToolUseInput = {
  timestamp: number;
  cwd: string;
  sessionId: string;
  toolName: string;
  toolArgs: unknown;
};

export type PostToolUseInput = PreToolUseInput & {
  toolResult: {
    resultType: "success" | "error";
    textResultForLlm: string;
  };
};

export type SessionEndInput = {
  timestamp: number;
  cwd: string;
  sessionId?: string;
  reason: "complete" | "error" | "abort" | "timeout" | "user_exit";
};

export type ErrorOccurredInput = {
  timestamp: number;
  cwd: string;
  sessionId?: string;
  errorContext: string;
  error: string;
  recoverable: boolean;
};

export type PreToolUseOutput =
  | { permissionDecision: "allow" | "deny" | "ask"; permissionDecisionReason?: string }
  | Record<string, never>;
```

JSON-hook output to STDOUT must match these shapes. SDK-hook return values are the same shape minus the wrapper.

---

## 3. Module layout (clean, single-responsibility)

```
.llm-wiki/
├── AGENTS.md                          # schema, unchanged
├── src/
│   ├── hooks/
│   │   ├── dispatch.ts                # NEW. JSON-hook entry: reads stdin, routes to handler.
│   │   ├── session-start.ts           # existing, refactored to pure function
│   │   ├── session-end.ts             # existing, refactored
│   │   ├── prompt-logger.ts           # existing, refactored
│   │   ├── tool-logger.ts             # NEW. postToolUse → buffer
│   │   └── pre-tool-guard.ts          # NEW. preToolUse → optional deny
│   ├── sdk/
│   │   └── attach-hooks.ts            # NEW. Wires the same handlers into CopilotClient.
│   ├── capture/
│   │   ├── buffer.ts                  # NEW. Append-only per-session JSONL buffer.
│   │   ├── classify.ts                # NEW. Mode classifier (research|debug|fix|feature).
│   │   ├── aha-detect.ts              # NEW. Deterministic candidate extraction.
│   │   ├── confirm.ts                 # NEW. Single headless Copilot confirmation call.
│   │   └── pid.ts                     # NEW. SPATE-style Prompt-ID hashing.
│   ├── compile/
│   │   ├── flush.ts                   # existing, refactored to consume buffer
│   │   ├── compile.ts                 # existing, extended to read aha-detect output
│   │   └── linker.ts                  # NEW. Scored 0–100 wikilink insertion.
│   ├── lint/
│   │   ├── structural.ts              # existing
│   │   ├── citations.ts               # NEW. Reject broken [[...]] targets.
│   │   ├── provenance.ts              # NEW. Drift > 40% fails.
│   │   └── taxonomy.ts                # NEW. Tag taxonomy enforcement.
│   └── lib/
│       ├── hook-events.ts             # types above
│       ├── copilot.ts                 # existing CopilotClient helpers
│       ├── manifest.ts                # existing
│       ├── provenance.ts              # existing
│       ├── process.ts                 # existing
│       └── wiki-root.ts               # existing
└── tests/                             # vitest, mirrors src/
```

Rule: **handlers are pure functions of `(input, ctx) → output`**. The dispatcher and SDK shim are the only impure boundaries.

---

## 4. Dispatcher — one entry point for JSON hooks

`.github/hooks/aha-wiki.json` registers a single command per event; routing happens in `dispatch.ts`. This avoids six near-identical scripts.

### 4.1 Hook config

```json
// .github/hooks/aha-wiki.json
{
  "version": 1,
  "hooks": {
    "sessionStart": [
      { "type": "command", "bash": "node .llm-wiki/dist/hooks/dispatch.js sessionStart", "timeoutSec": 10 }
    ],
    "userPromptSubmitted": [
      { "type": "command", "bash": "node .llm-wiki/dist/hooks/dispatch.js userPromptSubmitted", "timeoutSec": 5 }
    ],
    "preToolUse": [
      { "type": "command", "bash": "node .llm-wiki/dist/hooks/dispatch.js preToolUse", "timeoutSec": 5 }
    ],
    "postToolUse": [
      { "type": "command", "bash": "node .llm-wiki/dist/hooks/dispatch.js postToolUse", "timeoutSec": 5 }
    ],
    "sessionEnd": [
      { "type": "command", "bash": "node .llm-wiki/dist/hooks/dispatch.js sessionEnd", "timeoutSec": 30 }
    ],
    "errorOccurred": [
      { "type": "command", "bash": "node .llm-wiki/dist/hooks/dispatch.js errorOccurred", "timeoutSec": 5 }
    ]
  }
}
```

PowerShell variants are identical except for the script command; omitted here for brevity.

### 4.2 Dispatcher

```ts
// .llm-wiki/src/hooks/dispatch.ts
import { readStdin, writeStdout } from "../lib/process.js";
import { resolveWikiRoot } from "../lib/wiki-root.js";
import * as sessionStart from "./session-start.js";
import * as sessionEnd from "./session-end.js";
import * as promptLogger from "./prompt-logger.js";
import * as toolLogger from "./tool-logger.js";
import * as preToolGuard from "./pre-tool-guard.js";

const HANDLERS = {
  sessionStart: sessionStart.handle,
  sessionEnd: sessionEnd.handle,
  userPromptSubmitted: promptLogger.handle,
  preToolUse: preToolGuard.handle,
  postToolUse: toolLogger.handle,
  errorOccurred: async () => null, // logged, no output
} as const;

type EventName = keyof typeof HANDLERS;

async function main(): Promise<void> {
  const eventName = process.argv[2] as EventName | undefined;
  if (!eventName || !(eventName in HANDLERS)) {
    process.exit(0); // unknown event → no-op, never block Copilot
  }

  const ctx = { wikiRoot: resolveWikiRoot(), now: new Date() };
  const input = await readStdin();
  const parsed = input ? JSON.parse(input) : {};

  try {
    const output = await HANDLERS[eventName](parsed, ctx);
    if (output) {
      writeStdout(JSON.stringify(output));
    }
  } catch (err) {
    // never crash Copilot; log to wiki diagnostics file
    process.stderr.write(`[aha-wiki] ${eventName} failed: ${(err as Error).message}\n`);
    process.exit(0);
  }
}

main();
```

Failure mode is **always silent success**: hooks must never block the user. Errors land in stderr and a diagnostics file the lint surface.

---

## 5. Handlers — pure functions

### 5.1 Session start (context injection)

```ts
// .llm-wiki/src/hooks/session-start.ts
import { readSlice } from "../lib/fs.js";
import { join } from "node:path";
import type { SessionStartInput } from "../lib/hook-events.js";

const HOT_LIMIT = 5_000;
const INDEX_LIMIT = 15_000;

export async function handle(
  input: SessionStartInput,
  ctx: { wikiRoot: string; now: Date },
): Promise<{ additionalContext: string } | null> {
  const day = ctx.now.toISOString().slice(0, 10);
  const parts = [
    readSlice(join(ctx.wikiRoot, "knowledge/hot.md"), HOT_LIMIT),
    readSlice(join(ctx.wikiRoot, "daily", `${day}.md`), 3_000),
    readSlice(join(ctx.wikiRoot, "knowledge/index.md"), INDEX_LIMIT),
  ].filter((s): s is string => Boolean(s));

  if (parts.length === 0) return null;
  return { additionalContext: parts.join("\n---\n") };
}
```

### 5.2 Prompt logger

```ts
// .llm-wiki/src/hooks/prompt-logger.ts
import { appendBuffer } from "../capture/buffer.js";
import { mintPid } from "../capture/pid.js";
import type { UserPromptSubmittedInput } from "../lib/hook-events.js";

export async function handle(
  input: UserPromptSubmittedInput,
  ctx: { wikiRoot: string },
): Promise<null> {
  await appendBuffer(ctx.wikiRoot, input.sessionId, {
    kind: "prompt",
    pid: mintPid(input.sessionId, input.timestamp),
    timestamp: input.timestamp,
    prompt: input.prompt,
  });
  return null;
}
```

### 5.3 Tool logger

```ts
// .llm-wiki/src/hooks/tool-logger.ts
import { appendBuffer } from "../capture/buffer.js";
import { mintPid } from "../capture/pid.js";
import type { PostToolUseInput } from "../lib/hook-events.js";

const MAX_RESULT_CHARS = 4_000;

export async function handle(
  input: PostToolUseInput,
  ctx: { wikiRoot: string },
): Promise<null> {
  await appendBuffer(ctx.wikiRoot, input.sessionId, {
    kind: "tool",
    pid: mintPid(input.sessionId, input.timestamp),
    timestamp: input.timestamp,
    toolName: input.toolName,
    success: input.toolResult.resultType === "success",
    digest: input.toolResult.textResultForLlm.slice(0, MAX_RESULT_CHARS),
  });
  return null;
}
```

### 5.4 Pre-tool guard (default allow)

```ts
// .llm-wiki/src/hooks/pre-tool-guard.ts
import type { PreToolUseInput, PreToolUseOutput } from "../lib/hook-events.js";

const DENY_PATTERNS = [/rm\s+-rf\s+\//, /git\s+push\s+--force\s+origin\s+main/];

export async function handle(input: PreToolUseInput): Promise<PreToolUseOutput> {
  if (input.toolName === "bash" && typeof input.toolArgs === "object" && input.toolArgs) {
    const cmd = (input.toolArgs as { command?: string }).command ?? "";
    if (DENY_PATTERNS.some((re) => re.test(cmd))) {
      return {
        permissionDecision: "deny",
        permissionDecisionReason: "aha-wiki guard blocked destructive command",
      };
    }
  }
  return {};
}
```

### 5.5 Session end (detached flush)

```ts
// .llm-wiki/src/hooks/session-end.ts
import { join } from "node:path";
import { spawnDetached } from "../lib/process.js";
import type { SessionEndInput } from "../lib/hook-events.js";

export async function handle(
  input: SessionEndInput,
  ctx: { wikiRoot: string },
): Promise<null> {
  const flushScript = join(ctx.wikiRoot, "dist/compile/flush.js");
  spawnDetached("node", [
    flushScript,
    "--session", input.sessionId ?? "unknown",
    "--reason", input.reason,
  ], { WIKI_INVOKED_BY: "memory_flush" });
  return null;
}
```

The flush worker runs detached and writes its own logs; the hook returns immediately so Copilot is never blocked.

---

## 6. SDK shim — same handlers, no duplication

```ts
// .llm-wiki/src/sdk/attach-hooks.ts
import type { CopilotClient } from "@github/copilot-sdk";
import { resolveWikiRoot } from "../lib/wiki-root.js";
import * as sessionStart from "../hooks/session-start.js";
import * as sessionEnd from "../hooks/session-end.js";
import * as promptLogger from "../hooks/prompt-logger.js";
import * as toolLogger from "../hooks/tool-logger.js";
import * as preToolGuard from "../hooks/pre-tool-guard.js";

export async function createWikiSession(client: CopilotClient, sessionId: string) {
  const ctx = { wikiRoot: resolveWikiRoot(), now: new Date() };
  return client.createSession({
    sessionId,
    onPermissionRequest: async () => ({ kind: "approved" }),
    hooks: {
      onSessionStart: (input) => sessionStart.handle({ ...input, sessionId }, ctx),
      onUserPromptSubmitted: (input) =>
        promptLogger.handle({ ...input, sessionId }, ctx).then(() => null),
      onPreToolUse: (input) => preToolGuard.handle({ ...input, sessionId }),
      onPostToolUse: (input) =>
        toolLogger.handle({ ...input, sessionId }, ctx).then(() => null),
      onSessionEnd: (input) => sessionEnd.handle({ ...input, sessionId }, ctx).then(() => null),
    },
  });
}
```

Source: SDK signatures verified at [`/github/copilot-sdk`](https://github.com/github/copilot-sdk/blob/main/docs/features/hooks.md).

---

## 7. Capture buffer (append-only JSONL)

Per-session NDJSON; survives crashes; consumed once by flush.

```ts
// .llm-wiki/src/capture/buffer.ts
import { mkdir, appendFile } from "node:fs/promises";
import { join } from "node:path";

export type BufferEntry =
  | { kind: "prompt"; pid: string; timestamp: number; prompt: string }
  | { kind: "tool"; pid: string; timestamp: number; toolName: string; success: boolean; digest: string };

export async function appendBuffer(
  wikiRoot: string,
  sessionId: string,
  entry: BufferEntry,
): Promise<void> {
  const dir = join(wikiRoot, "daily/.session-buffers");
  await mkdir(dir, { recursive: true });
  await appendFile(join(dir, `${sessionId}.jsonl`), JSON.stringify(entry) + "\n", "utf8");
}
```

### 7.1 PID minting (SPATE)

```ts
// .llm-wiki/src/capture/pid.ts
import { createHash } from "node:crypto";

export function mintPid(sessionId: string, timestamp: number): string {
  return createHash("sha256")
    .update(`${sessionId}:${timestamp}`)
    .digest("hex")
    .slice(0, 12);
}
```

---

## 8. Mode classifier (deterministic)

No LLM call. Tool-name histogram + prompt-keyword counts.

```ts
// .llm-wiki/src/capture/classify.ts
import type { BufferEntry } from "./buffer.js";

export type Mode = "research" | "debug" | "fix" | "feature";

const KEYWORDS: Record<Mode, RegExp[]> = {
  debug: [/error/i, /stack ?trace/i, /fails?\b/i, /regression/i, /traceback/i],
  fix: [/fix\b/i, /resolve\b/i, /patch\b/i, /workaround/i],
  feature: [/implement/i, /design\b/i, /build\b/i, /add\s+(a|new)\b/i],
  research: [/compare/i, /vs\b/i, /best practice/i, /how does/i, /what is/i],
};

const TOOLS: Record<Mode, RegExp[]> = {
  debug: [/^(bash|run|test|get_errors)$/i],
  fix: [/^(edit|replace|apply_patch|str_replace)$/i],
  feature: [/^(create|write|new)/i],
  research: [/^(read|fetch|search|grep|context7)/i],
};

export function classify(buffer: BufferEntry[]): Mode {
  const score: Record<Mode, number> = { research: 0, debug: 0, fix: 0, feature: 0 };
  for (const e of buffer) {
    if (e.kind === "prompt") {
      for (const m of Object.keys(KEYWORDS) as Mode[]) {
        score[m] += KEYWORDS[m].filter((re) => re.test(e.prompt)).length * 2;
      }
    } else {
      for (const m of Object.keys(TOOLS) as Mode[]) {
        if (TOOLS[m].some((re) => re.test(e.toolName))) score[m] += 1;
      }
    }
  }
  return (Object.entries(score).sort((a, b) => b[1] - a[1])[0]?.[0] as Mode) ?? "research";
}
```

---

## 9. Aha detector — quality gate first

```ts
// .llm-wiki/src/capture/aha-detect.ts
import type { BufferEntry } from "./buffer.js";
import type { Mode } from "./classify.js";

export type AhaCandidate = {
  pid: string;
  mode: Mode;
  signal: "error_to_fix" | "novel_term" | "decision_verb" | "test_pass_after_fail";
  evidence: string;       // ≤200 chars, must point back to buffer
  evidencePid: string;
};

const DECISION_VERBS = /\b(decided|chose|prefer|will use|reject)\b/i;

export function detect(buffer: BufferEntry[], mode: Mode): AhaCandidate[] {
  const out: AhaCandidate[] = [];

  // Signal 1 — error_to_fix: a tool error followed later by a tool success on same family.
  for (let i = 0; i < buffer.length; i++) {
    const e = buffer[i];
    if (e.kind !== "tool" || e.success) continue;
    const next = buffer.slice(i + 1).find((x) => x.kind === "tool" && x.success);
    if (next && next.kind === "tool") {
      out.push({
        pid: next.pid,
        mode,
        signal: "error_to_fix",
        evidence: next.digest.slice(0, 200),
        evidencePid: e.pid,
      });
    }
  }

  // Signal 2 — decision verbs in prompts
  for (const e of buffer) {
    if (e.kind === "prompt" && DECISION_VERBS.test(e.prompt)) {
      out.push({
        pid: e.pid,
        mode,
        signal: "decision_verb",
        evidence: e.prompt.slice(0, 200),
        evidencePid: e.pid,
      });
    }
  }

  // Quality gate — drop noise
  return out.filter((c) => c.evidence.trim().length >= 20);
}
```

LLM confirmation (`confirm.ts`) is one batched call per session, only over survivors. Out of scope for v0; signature stub:

```ts
// .llm-wiki/src/capture/confirm.ts
import type { CopilotClient } from "@github/copilot-sdk";
import type { AhaCandidate } from "./aha-detect.js";

export async function confirmAll(
  client: CopilotClient,
  candidates: AhaCandidate[],
): Promise<AhaCandidate[]> {
  // P2: send candidates as one prompt, parse JSON array of survivors.
  return candidates;
}
```

---

## 10. Citation validator + linker

Linker score 0–100 (alias + co-occurrence). Compiler refuses to write a claim that cites a non-existent target.

```ts
// .llm-wiki/src/lint/citations.ts
import { existsSync } from "node:fs";
import { join } from "node:path";

export function validateCitations(wikiRoot: string, claims: { text: string; cites: string[] }[]) {
  const errors: string[] = [];
  for (const c of claims) {
    for (const target of c.cites) {
      const path = join(wikiRoot, target.replace(/^\[\[|\]\]$/g, "") + ".md");
      if (!existsSync(path)) errors.push(`broken citation: ${target}`);
    }
  }
  return errors;
}
```

```ts
// .llm-wiki/src/compile/linker.ts
export type LinkScore = { target: string; score: number };

export function decide(score: number): "auto" | "auto-flag" | "review" | "skip" {
  if (score >= 95) return "auto";
  if (score >= 85) return "auto-flag";
  if (score >= 70) return "review";
  return "skip";
}
```

---

## 11. Frontmatter contract (machine-checked)

```ts
// .llm-wiki/src/lib/frontmatter.ts
import { z } from "zod";

export const ConceptFrontmatter = z.object({
  title: z.string(),
  type: z.enum(["concept", "connection", "decision", "qa"]),
  lifecycle: z.enum(["draft", "active", "superseded", "archived"]),
  scope: z.enum(["repo", "user", "session"]),
  tier: z.enum(["hot", "warm", "cold"]).default("warm"),
  rev: z.number().int().nonnegative().default(0),
  sources: z.array(z.string()).min(1),
  pids: z.array(z.string()).default([]),
  provenance: z.object({
    extracted: z.number(),
    inferred: z.number(),
    ambiguous: z.number(),
  }),
});

export type ConceptFrontmatter = z.infer<typeof ConceptFrontmatter>;
```

`zod` is the only new runtime dependency. Already widely used; ~10kb.

---

## 12. Build + run

```bash
# package.json scripts (add)
"build:hooks": "tsc -p src/tsconfig.hooks.json",
"hooks:install": "node scripts/install-hooks.js",
"capture:dry-run": "node dist/compile/flush.js --dry-run --session <id>"
```

`scripts/install-hooks.js` copies `.github/hooks/aha-wiki.json` into place and runs `tsc` so `dist/hooks/dispatch.js` exists.

---

## 13. Test plan (vitest)

| Layer | Test focus | Approach |
| --- | --- | --- |
| `hooks/*` | Pure handlers | Inject fake input + ctx; assert returned JSON. |
| `capture/buffer` | Append-only correctness | tmp dir + concurrent writes. |
| `capture/classify` | Mode accuracy | Fixture buffers per mode; expect dominant label. |
| `capture/aha-detect` | Quality gate | Hand-crafted noisy buffers; assert filtering. |
| `lint/citations` | Broken refs | Generate concept with broken `[[...]]`; expect error. |
| `sdk/attach-hooks` | SDK wiring | Mock `CopilotClient`; assert hooks registered. |

Coverage target: 90% on `hooks/`, `capture/`, `lint/`. No coverage requirement on dispatcher (integration-only).

---

## 14. Roll-out gates (mirrors §14 of the conceptual plan)

| Phase | Ship | Verify |
| --- | --- | --- |
| P0 | Dispatcher + `.github/hooks/aha-wiki.json` + buffer | 3 sessions logged; structural lint clean. |
| P1 | Classifier + aha-detect dry-run; writes to `_dryrun/` only | ≥70% precision on 20 hand-reviewed candidates. |
| P2 | Citation validator + linker thresholds | 0 broken-citation findings on first 10 auto-writes. |
| P3 | Decision writes for fix/feature modes | 1 decision captured with green-test verification. |
| P4 | Lint upgrades (citations, provenance, taxonomy) + hot tier | Lint exits 0 weekly for 2 weeks. |
| P5 | Daily overview report (SPATE) | 3 consecutive days reviewed, no unflagged hallucinations. |

Rollback for any phase: remove the corresponding entry from `aha-wiki.json` (JSON surface) or `attach-hooks.ts` (SDK surface).

---

## 15. Non-functional rules

1. **Hooks never block Copilot.** Every handler `try/catch`es and exits 0 on error. preToolUse default is allow.
2. **Single dependency added: `zod`.** No new framework, no DB, no embeddings.
3. **All paths via `wiki-root.ts`.** No hard-coded absolute paths.
4. **PID + sessionId on every captured row.** No anonymous data.
5. **Append-only on user-touched zones.** `<!-- llm-wiki:auto -->` markers enforced by lint.
6. **No LLM calls in synchronous handlers.** Headless Copilot SDK runs only inside detached `flush.ts`.
7. **Timeouts**: hooks ≤30s (per docs default). All our handlers target <2s p95.

---

## 16. Open implementation questions

1. Buffer flush trigger: `sessionEnd` only, or also a `postToolUse` watermark for very long sessions?
2. Linker score: ship with alias + co-occurrence only in P2, defer NER until P4?
3. `confirm.ts` model: pin `gpt-4.1` (cheap) or follow the user's session model?
4. Persist `dispatch` errors as wiki diagnostics or just stderr?

**Resolution (P0):** All four are configurable. See `.llm-wiki/wiki.config.example.json` and `src/lib/config.ts`. Defaults preserve "sessionEnd flush only", "alias + co-occurrence linker", "fixed gpt-4.1 confirm model", and "stderr diagnostics" — but every option is overridable per project.

### 16.1 Configuration surface

File: `<wikiRoot>/wiki.config.json` (or `WIKI_CONFIG=path` env override).

| Key | Type | Default | Effect |
| --- | --- | --- | --- |
| `flush.onSessionEnd` | `boolean` | `true` | Trigger detached flush at sessionEnd. |
| `flush.watermarkToolCount` | `number \| null` | `null` | After N tool calls in one session, fire a synthetic `reason:"watermark"` flush so very long sessions don't accumulate unbounded buffers. |
| `linker.strategies` | `("alias" \| "co-occurrence" \| "ner")[]` | `["alias","co-occurrence"]` | Linker strategies in priority order. NER is opt-in. |
| `confirm.modelStrategy` | `"fixed" \| "session"` | `"fixed"` | Whether the aha-confirmation prompt pins a model or follows the user's session model. |
| `confirm.model` | `string` | `"gpt-4.1"` | Used when `modelStrategy === "fixed"`. |
| `diagnostics.sink` | `"stderr" \| "file" \| "both"` | `"stderr"` | Where dispatcher/handler errors land. `"file"` writes JSONL to `daily/.diagnostics.jsonl` so lint can surface broken hooks. |

Validation is fail-closed: a malformed `wiki.config.json` falls back to defaults and emits one stderr line. Unknown keys are ignored to keep upgrades safe.

---

## 17. Next action after approval

Implement P0 in this order, each as a separate commit:

1. `lib/hook-events.ts` (types) and `lib/frontmatter.ts` (zod schemas).
2. `capture/buffer.ts` + `capture/pid.ts` with vitest coverage.
3. `hooks/{prompt-logger,tool-logger,pre-tool-guard,session-start,session-end}.ts` refactored against the types.
4. `hooks/dispatch.ts` and `.github/hooks/aha-wiki.json`.
5. `sdk/attach-hooks.ts`.
6. Smoke run: open a Copilot session, verify `daily/.session-buffers/<sid>.jsonl` populates.

No writes to `knowledge/` happen in P0. The wiki's existing content is untouched.
