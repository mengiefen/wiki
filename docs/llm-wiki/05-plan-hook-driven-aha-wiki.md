# Plan — Hook-Driven Aha-Moment Wiki for GitHub Copilot

> Status: Draft for review
> Date: 2026-04-30
> Owner: cdd-agent
> Replaces: ad-hoc manual `/wiki-*` invocation
> Builds on: existing `.llm-wiki/` TypeScript pipeline, dev-docs research 00-04

---

## 1. Problem

The current `.llm-wiki` works only when the developer manually runs scripts or starts the SDK wrapper. VS Code Copilot Chat does not auto-trigger anything. As a result:

- Aha moments are lost the moment the chat closes.
- Repeated mistakes happen because the wiki is not consulted before action.
- Knowledge capture depends on the developer remembering to run a tool while focused on coding.

The system must become **automatic, signal-driven, and work-mode aware**, with zero manual prompting required to keep the wiki growing.

---

## 2. Goals

1. Native GitHub Copilot integration through `.github/hooks/*.json` (no wrapper required).
2. Automatic capture of aha moments during four work modes:
   - Research (gathering information, comparing options)
   - Debugging (diagnosing failures)
   - Fixing (applying corrections, learning the cause)
   - Developing (designing or implementing new features)
3. One canonical wiki structure (compiled truth + timeline) for all modes.
4. Provenance is mandatory; no synthetic claims without source.
5. Award-winning means: low friction, high recall, fast retrieval, no duplication, real lint.
6. Work asset over time: every session strengthens the wiki, not chat history.

---

## 3. Non-Goals

- No vector DB until total articles exceed 2000.
- No multi-user collaboration in v1.
- Not a chat archiver; the wiki stores distilled knowledge only.
- Not a replacement for ADRs or README; complementary.

---

## 4. Foundations Adopted From Research

From `00-karpathy-llm-wiki-original.md` ([gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)):
- Three layers: raw sources, compiled wiki, schema (`AGENTS.md`). LLM owns the wiki, sources immutable.
- Index-guided retrieval; no embeddings under ~500 articles, RAG only past ~2000.
- `index.md` (content catalog) + `log.md` (chronological, parseable prefix) as the navigation primitives.

From `02-github-copilot-hooks-agents-research.md` and the [Copilot customization cheat sheet](https://docs.github.com/en/copilot/reference/customization-cheat-sheet):
- `.github/hooks/*.json` events fire automatically with **guaranteed execution** at configured lifecycle points; this is exactly the property the existing wiki lacks.
- Skills live under `.github/skills/<name>/SKILL.md` and are auto-loaded when relevant.
- Hooks are in preview for VS Code, GA for CLI and github.com; design must work on both surfaces.

From `04-open-source-mechanisms-tricks.md` and online comment thread on Karpathy's gist:
- gbrain compiled-truth + timeline pattern; typed knowledge graph with auto-link extraction.
- obsidian-wiki manifest delta, cross-linker, 8-category lint; wiki-update git-delta sync.
- PAI hot/warm/cold memory tiers, TELOS, classifier-driven mode + tier on `UserPromptSubmit`.
- Provenance tagging (`extracted` / `inferred` / `ambiguous`).

From Anthropic's [Claude Code best practices](https://code.claude.com/docs/en/best-practices):
- Hooks are for "actions that must happen every time with zero exceptions"; CLAUDE.md is advisory, hooks are deterministic. Same logic applies to Copilot hooks.
- Subagents in their own context window are the leverage tool for investigation that would otherwise pollute main context. Capture pipeline must run as detached process, not in-session.
- Plan / explore / verify loop: most aha moments live at the verify boundary (test failed → fixed, lint failed → passed). Detector must key on these transitions.

From [`coleam00/claude-memory-compiler`](https://github.com/coleam00/claude-memory-compiler):
- `SessionEnd + PreCompact` hooks both feed flush; PreCompact is the safety net when long sessions auto-compact mid-conversation. Copilot equivalent: hook into `sessionEnd` plus monitor for `infiniteSessions.backgroundCompactionThreshold`.
- The flush worker uses the agent's own SDK so cost stays under the existing subscription. We will do the same with headless Copilot SDK calls.
- After-hours auto-compile (e.g. past 18:00 local) so the developer's interactive sessions are never blocked by compilation.

From community implementations cited on Karpathy's gist (verified in fetch):
- **`badwally/TheKnowledge`**: every claim must cite a real `[[sources/]]` link; the validator **rejects writes** with broken or fabricated source links. Backlinks are bidirectional. Span anchors (`#1820`, `#p7`, `#para3`) point at the exact spot in the source. Drafts use `--draft` to downgrade to a warning.
- **`7xuanlu/Origin`**: a **quality gate before storage matters more than any retrieval improvement**. Filtering noise at the door beat every retrieval tweak. Background daemon runs independently of any agent on idle / session-end / daily triggers.
- **`do-y-lee/wikiloom`**: linking is **scored 0–100** with explicit thresholds (auto-insert ≥95, auto-with-flag ≥85, pending review ≥70, ignore <70). Chunk-level provenance via `sha256(source_hash + chunk_index)`. Human edits protected by `<!-- wikiloom:auto -->` body marker so manual content survives `--force`. Audit trail is just `git log` with classifying prefixes (`ingest:`, `lint:`, `merge:`, `human-edit:`).
- **`gowtham0992/link`**: in-memory inverted token index makes search O(1) at any wiki size; `/api/context?topic=X` returns the primary page **plus its full graph neighborhood** so agents stop re-reading `index.md` every turn.
- **`AEVYRA/llm-wiki-coordination`**: multi-agent coordination layer adds memory tiers (procedural / semantic / episodic / working), typed relations, soft-canonical with `rev:` tracking, separate honest back-channel from canonical voice.
- **`vmarinogg/MOM`**: structured memory documents with `type / lifecycle / tags / scope / provenance` — not free-form markdown — so agents can reason over them without re-reading.
- **`BarryEJames` SPATE**: every entry pinned via a Prompt ID (PID) registry; self-constructing taxonomy refined from daily activity; daily light-touch overview email surfaces hallucinations before they propagate. Hallucination immunity becomes an emergent property of PID + daily review.
- **`Tencent/WeKnora`** and **`Beever-AI/beever-atlas`**: typed knowledge graph materialized alongside markdown so contradictions and stale claims surface during lint, not just as wikilinks.

From existing `.llm-wiki`:
- Reuse TypeScript pipeline (`flush`, `compile`, `lint`, `query`, `learn`).
- Reuse provenance, manifest, and Copilot SDK utilities.
- Keep storage layout (`daily/`, `knowledge/concepts|connections|qa|learned`).

---

## 5. Language Decision

Stay TypeScript.

Rationale:
- Existing pipeline is mature and tested (`.llm-wiki/dist/`).
- `@github/copilot-sdk` is first-class TypeScript.
- Hook scripts are tiny shell-invocable processes; runtime difference is negligible.
- Migrating to Python would lose value already shipped without solving the actual problem (which is hook-driven activation, not language).

Python entry remains possible later for ML-heavy enrichment (semantic clustering, embeddings) but is not on the critical path.

---

## 6. Architecture Overview

```
GitHub Copilot Chat / CLI / github.com
            │
            ▼
.github/hooks/aha-wiki.json  ── deterministic events
            │
            ├── sessionStart        → inject hot.md + index.md slice
            ├── userPromptSubmitted → log prompt to session buffer
            ├── postToolUse         → log tool name + result digest
            ├── preToolUse          → block dangerous ops, optional
            └── sessionEnd          → trigger flush + classify + compile

Background workers (TypeScript, headless Copilot SDK)
            │
            ├── flush.ts        session buffer → daily/<date>.md
            ├── classify.ts     mode detector (research|debug|fix|feature)
            ├── aha-detect.ts   aha signal extractor
            ├── compile.ts      daily → concepts/connections/qa/decisions
            ├── learn.ts        append-only TELOS in learned/<area>.md
            └── lint.ts         8-category health check

Knowledge layer (committed)
            │
            └── .llm-wiki/knowledge/
                  ├── index.md
                  ├── hot.md
                  ├── concepts/        atomic facts
                  ├── connections/     cross-cutting insights
                  ├── decisions/       ADR-style records
                  ├── qa/              filed answers
                  └── learned/         per-area TELOS append-only
```

---

## 7. Capture Modes and Aha Heuristics

Deterministic signals (no LLM needed for triage) keyed by `postToolUse` and prompt text.

### 7.1 Research mode
Triggered by:
- Repeated read-only tool use without code edits.
- Web/docs lookups (`fetch_webpage`, `mcp_context7_*`).
- Prompts with comparative phrasing.
Aha signal: a new vocabulary term referenced 3+ times with no concept page.

Capture target: `concepts/` and `connections/`.

### 7.2 Debugging mode
Triggered by:
- Tool sequences containing test runs, stack traces, or `get_errors` output.
- Prompts containing "fails", "error", "regression".
Aha signal: an error message resolved in the same session; capture cause + fix.

Capture target: `learned/<area>.md` and `decisions/<slug>.md`.

### 7.3 Fixing mode
Triggered by:
- File edits following a debugging signal.
- A test transitioning fail → pass within the session.
Aha signal: minimal diff that resolved a known failure mode.

Capture target: `decisions/` plus reference link from related concept.

### 7.4 Feature development mode
Triggered by:
- New file creation, multiple coordinated edits, branch indicators.
- Prompts with "design", "build", "implement".
Aha signal: explicit decision moment ("we will use X because Y").

Capture target: `decisions/` and `concepts/` for new patterns introduced.

---

## 8. Aha Detector Pipeline

Runs detached at `sessionEnd` (and on `PreCompact` safety net, mirroring claude-memory-compiler). Cheap, deterministic triage; LLM-confirmed only for survivors.

1. Read session buffer (prompts + tool digests + diffs).
2. Classify mode (cheap keyword + tool histogram, PAI-style classifier optional later).
3. Run aha rules per mode (regex + transitions + counts).
4. **Quality gate** (Origin lesson): drop candidates failing minimum signal (no diff, no error→fix, no decision verb, no novel term ≥3 mentions). Filtering at the door beats retrieval tweaks.
5. Forward only survivors to a single headless Copilot prompt for confirmation and slot-filling.
6. Output structured JSON per candidate: `{ pid, mode, area, claim, evidence_span, suggested_path, action, confidence }` where `pid` is a SPATE-style Prompt ID hashed from `(session_id, prompt_index, tool_index)`.
7. **Citation validator** (TheKnowledge lesson): every claim must reference an existing daily log line via wikilink; broken refs reject the write, drafts downgrade to lint warnings.
8. **Linking score** (WikiLoom lesson): wikilinks computed 0–100 (alias + NER + co-occurrence). ≥95 auto, 85–94 auto + flag, 70–84 pending review, <70 ignore. The LLM never decides where wikilinks go.
9. Append validated learnings via `learn.ts`; write candidate concept skeletons via `compile.ts`; commit with prefixed message (`aha:`, `compile:`, `lint:`).

This avoids paying LLM cost for every prompt while preserving precision and provenance.

---

## 9. Storage Conventions

### 9.1 Compiled-truth + timeline (gbrain pattern)
Every concept, connection, and decision file uses two zones split by `---`. Frontmatter is structured (MOM lesson) so agents can filter without re-reading bodies:

```markdown
---
title: ...
type: concept | connection | decision | qa
lifecycle: draft | active | superseded | archived
scope: repo | user | session
tier: hot | warm | cold        # PAI memory tiers
rev: 4                          # AEVYRA soft-canonical revision
sources: ["daily/2026-04-30.md#L42", "docs/dev-docs/..."]
pids: ["a3f1", "b27c"]          # SPATE prompt-ids
provenance: { extracted: 80, inferred: 15, ambiguous: 5 }
---

Compiled truth (rewritten as understanding evolves).

<!-- llm-wiki:auto -->

---

- 2026-04-30 — first observation, [[daily/2026-04-30#L42]] (pid: a3f1)
- 2026-05-02 — refinement after revisiting docs (pid: b27c)
```

Content above the `<!-- llm-wiki:auto -->` marker is human-protected (WikiLoom rule); the compiler must never overwrite it, even with `--force`.

### 9.2 Decisions
ADR-lite format under `knowledge/decisions/` with: context, decision, alternatives, consequences, triggering daily log link, and outcome verification (test passed, build green, etc.).

### 9.3 TELOS
Append-only `knowledge/learned/<area>.md`. One bullet per insight, ISO date, PID, source link. Never rewrite history.

### 9.4 Provenance and citation rule
- Every claim cites an existing path: a daily log line, a source under `raw/`, or an external URL with archive snapshot.
- Citation validator at write time rejects broken `[[...]]` targets (TheKnowledge rule). Drafts (`--draft`) downgrade to a lint warning.
- Backlinks are bidirectional: writing a claim that cites `daily/X.md` updates a `wiki_pages:` field on that daily entry, lint flags any break in either direction.
- Span anchors are encouraged: `#L42` for log lines, `#p7` for paragraph 7 of a source, `#1820` for a video timestamp.

### 9.5 Memory tiers (PAI / AEVYRA)
- `hot.md`: top N items by recency × access count, regenerated nightly. Loaded at every `sessionStart`.
- `warm/`: active concepts and decisions, loaded on `index.md` reference.
- `cold/`: archived or superseded; read only on explicit query.
- Procedural / semantic / episodic / working memory are tagged via `type` + `scope` rather than physical folders to keep the tree shallow.

---

## 10. Hook Implementation

`.github/hooks/aha-wiki.json` registers all five events. Each calls a tiny dispatcher:

```bash
node .llm-wiki/dist/hooks/dispatch.js <event-name>
```

`dispatch.js` reads stdin (Copilot provides event payload), routes to:
- `session-start` (context injection)
- `prompt-logger` (append to session buffer)
- `tool-logger` (digest tool args/results)
- `pre-tool-guard` (optional safety; default allow)
- `session-end` (spawn flush detached)

All processes use existing `.llm-wiki/src/lib/*` for path resolution, manifest, and provenance.

---

## 11. Compile Stage Behavior

`compile.ts` already supports incremental delta. Extend it:

1. Read changed daily logs (existing).
2. Read aha-detect JSON output.
3. Group candidates by mode and area.
4. Update or create:
   - `concepts/` for terms newly defined or reused.
   - `connections/` for paired-mention threshold (3+ co-mentions).
   - `decisions/` for explicit decision slots.
   - `qa/` from `--file-back` queries.
5. Refresh `index.md` (categories stable) and `hot.md` (top N by recency + access).
6. Run lint after compile; fail loudly if structural checks regress.

---

## 12. Lint Upgrades

Existing structural checks remain. Add the obsidian-wiki / gbrain 8-category set, plus citation rules:

1. Orphans (no inbound links).
2. Broken wikilinks (target missing).
3. Stale content (timeline last entry > 90 days while source updated).
4. Provenance drift (inferred > 40%).
5. Missing frontmatter required fields (`type`, `lifecycle`, `sources`, `pids`).
6. Tag taxonomy violations against self-constructing `_meta/taxonomy.md` (SPATE-style, refined from daily activity).
7. Duplicate concept detection by title alias matching ≥85.
8. Citation integrity: every claim has a resolvable `[[sources/]]` or `[[daily/]]` target; bidirectional backlink consistency.

LLM contradiction check stays optional for cost control. Human-protected zone (`<!-- llm-wiki:auto -->`) is enforced by lint, not just by the compiler.

---

## 13. Slash Commands (Manual Override)

Keep current commands but treat as override-only:
- `/wiki-query`
- `/wiki-update`
- `/wiki-lint`
- `/wiki-ingest <file>`
- `/wiki-learn <area> <text>`
- `/wiki-auto-flush`

Day-to-day usage should never require these once hooks are active.

---

## 14. Roll-out Steps

Each step has a verifiable exit gate (Claude Code best practice: "give the agent a way to verify its work"). No step ships without its check passing.

1. **P0 — Hook plumbing.** Land `.github/hooks/aha-wiki.json` + dispatcher. No writes; only logs to `.llm-wiki/daily/.session-buffers/`. Gate: 3 sessions logged with no error; manual `lint` clean.
2. **P1 — Dry-run detector.** Aha detector runs at `sessionEnd`, writes only to `.llm-wiki/_dryrun/<date>.json`. Gate: precision ≥ 70% on a 20-sample human review.
3. **P2 — Citation validator + linking score.** Compiler writes concept skeletons but only with valid citations and links scored ≥85. Gate: zero broken-citation lint findings on the first 10 auto-writes.
4. **P3 — Decisions writes.** Enable `decisions/` writes for fix-mode and feature-mode signals only. Gate: 1 decision captured cleanly with green test verification.
5. **P4 — Lint upgrades + taxonomy.** Ship the 8-category lint, taxonomy file, hot/warm/cold tiers and `hot.md` regenerator. Gate: lint exits 0 weekly for two weeks.
6. **P5 — Daily overview (SPATE).** Generate a daily markdown overview of new captures so the human can pin or reject within minutes. Gate: human reviews 3 consecutive days without unflagged hallucinations.

Rollback at any step is removing the corresponding hook entry; no other state change required.

---

## 15. Success Criteria

- 80% of resolved bugs in a week generate at least one captured decision or learning.
- 0 manual `/wiki-*` invocations needed for routine knowledge capture.
- Wiki size grows in proportion to active development; lint passes weekly.
- New session start consistently surfaces relevant prior context within first response.
- Repeated mistakes drop measurably (track via `learned/` references over time).

---

## 16. Risks and Mitigations

- VS Code hooks are preview: fall back to CLI/github.com paths and manual `/wiki-auto-flush`.
- Aha detector noise: gated rollout, dry-run logs, easy to disable.
- Token cost on confirmation step: batch per session, cap candidates to top N.
- Provenance bypass: lint blocks merges with high inferred drift.

---

## 17. Out of Scope for v1

- Cross-repo wiki federation.
- Embedding-based retrieval.
- Web UI; rely on Obsidian and markdown.
- Automatic ADR generation for trivial edits.

---

## 18. Open Questions

1. Should `decisions/` mirror real ADR numbering or remain slug-based?
2. Should the detector run synchronously at `sessionEnd` or as a background daemon?
3. Should `hot.md` be regenerated per session or daily?
4. Should we adopt typed wikilinks (gbrain) for relationships, or keep shortest-path only?

---

## 19. Next Step

Review and approve this plan. After approval the first execution unit will be:

- Add `.github/hooks/aha-wiki.json` registering all events.
- Implement `dispatch.js`, `prompt-logger`, `tool-logger`, and dry-run aha detector.
- Land lint taxonomy and provenance drift checks.

No content changes to the existing wiki until detector precision is validated.
