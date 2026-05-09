# Autonomous Engineering Nervous System (AENS)
## Product Requirements Document — v1.0

> Synthesized from: Matt Pocock's `mattpocock/skills`, the Cybernetic Agent Workflow model,
> the Stakeholder Sandbox design, the Scribe/Knowledge-Graph agent, and live research
> (verified May 2026).

---

## ⚠️ Verified Corrections Before We Build

| Claim in conversation | Verified truth |
|---|---|
| "4 skills in mattpocock/skills" | **21+ skills** organized in `engineering/`, `productivity/`, `misc/` folders |
| Generic "Firecracker sandbox" | Three real options: **E2B** (~150ms cold start, best SDKs), **Daytona** (27–90ms, fastest, stateful), **Northflank** (unlimited session duration, Kata+gVisor) |
| Central orchestrator implied | 2025 best practice is **event choreography** (no central controller) — agents subscribe to a pub/sub mesh independently |
| "npx skills@latest add ..." | Correct install syntax confirmed |

---

## 1. Vision

Most teams use AI agents as fast typists. AENS treats the codebase as a **living organism** — one where agents don't just generate code, they participate in a governance loop that senses, debates, executes with discipline, validates against reality, and continuously fights its own decay.

**The human role becomes:** Design interfaces → Set governance thresholds → Review Architecture incidents.
**Everything else runs.**

---

## 2. Core Philosophy

> **Slow down the generation. Speed up the feedback.**

| Principle | Matt Pocock calls it | Cybernetics calls it |
|---|---|---|
| Interview before coding | "Slow down to speed up" | Closed-loop reflex |
| Vertical slice only | "Don't outrun your headlights" | Minimal viable signal |
| Isolated bounded modules | "Deep Modules" | Encapsulated subsystem |
| Continuous self-assessment | "TDD red-green" | Negative feedback loop |

---

## 3. System Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                     AENS — Pub/Sub Event Mesh                               │
│  (No central orchestrator. Agents subscribe to events, publish results.)    │
└──────────────────────────┬──────────────────────────────────────────────────┘
                           │ GitHub Webhook / Issue Created
                           ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│  PHASE 1: CONCEPTUAL VALIDATION                                              │
│                                                                              │
│  ┌─────────────┐   debate    ┌──────────────┐                               │
│  │  Advocate   │ ◄─────────► │   Skeptic    │  ← Stakeholder Debate Sandbox │
│  │  Agent      │             │   Agent      │    (isolated, no write access) │
│  └──────┬──────┘             └──────┬───────┘                               │
│         └──────────┬────────────────┘                                       │
│                    ▼                                                         │
│           ┌────────────────┐                                                 │
│           │    Arbiter     │ → converged? → CONTEXTUAL ANCHOR .md           │
│           │    Agent       │ → deadlock?  → single question to human        │
│           └────────────────┘                                                 │
│                    │                                                         │
│                    ▼                                                         │
│           📄 CONTEXTUAL ANCHOR (per-task)                                   │
│           • Ubiquitous Language glossary                                     │
│           • Design Decision record (what + why)                              │
│           • Scope boundary + explicit out-of-scope list                      │
│           • Edge cases surfaced (resolved + known unknowns)                  │
│           • Acceptance criteria in plain behavior terms                      │
│                    │                                                         │
│                    ▼                                                         │
│           🧠 SCRIBE fires → writes to /.knowledge/concepts/                 │
└──────────────────────────────────────────────────────────────────────────────┘
                           │ Contextual Anchor committed → event published
                           ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│  PHASE 2: ATOMIC IMPLEMENTATION (TDD Enforcement Loop)                      │
│                                                                              │
│  Implementer Agent is BLOCKED from src/ until:                              │
│                                                                              │
│  ┌──────────┐                                                                │
│  │  RED     │ Write test → run → fail                                       │
│  │  GATE    │ ┌─ Syntax/import error? → REVERT, fix test first             │
│  │          │ └─ Logic failure?       → PROCEED to Green                   │
│  └────┬─────┘                                                                │
│       ▼                                                                      │
│  ┌──────────┐  Model Debate (optional, non-trivial functions):              │
│  │  GREEN   │  Run same prompt → Claude + GPT-4o + Llama                   │
│  │  GATE    │  Compare ASTs → Consensus Agent picks winner                 │
│  │          │  (Big-O + Cognitive Load score, not style)                   │
│  └────┬─────┘                                                                │
│       ▼                                                                      │
│  ┌──────────┐                                                                │
│  │ REFACTOR │  Touch ONLY direct call chain of function under test         │
│  │  GATE    │  Stability Snapshot: hash full passing suite                 │
│  │          │  Any regression → Architecture Review Agent fires            │
│  └────┬─────┘                                                                │
│       ▼                                                                      │
│   Vertical Slice committed → event published                                │
│   🧠 SCRIBE fires → writes to /.knowledge/bugs/ + /.knowledge/codebase/    │
└──────────────────────────────────────────────────────────────────────────────┘
                           │ Slice committed → event published
                           ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│  PHASE 3: MULTI-LAYER VALIDATION (The Immune System)                        │
│                                                                              │
│  ┌──────────────────────────────────────────────────────┐                  │
│  │  SHADOW TWIN                │  CHAOS AGENT           │                  │
│  │  Mirror of prod             │  Injects:              │                  │
│  │  Anonymized real traffic    │  • Latency spikes       │                  │
│  │  10,000 simulated sessions  │  • Partial failures     │                  │
│  │  Economic Yield check:      │  • Race conditions      │                  │
│  │  conversion, TTI, latency   │  • Malformed inputs     │                  │
│  └──────────────┬──────────────┴──────────┬─────────────┘                  │
│                 │                          │                                 │
│                 └──────────┬───────────────┘                                │
│                            ▼                                                 │
│  ┌─────────────────────────────────────────────────────┐                   │
│  │  IMMUNE AGENT                                        │                   │
│  │  Generates exploit payloads against own sandbox      │                   │
│  │  On success: synthesize WAF rule / eBPF probe NOW    │                   │
│  │  Then open parallel PR for long-term code fix        │                   │
│  └────────────────────────┬────────────────────────────┘                   │
│                            ▼                                                 │
│  ┌─────────────────────────────────────────────────────┐                   │
│  │  MERGE GOVERNOR                                      │                   │
│  │                                                       │                   │
│  │  mergeScore =                                        │                   │
│  │    0.40 × testPassRate                               │                   │
│  │    0.30 × securityScore      (Immune Agent)         │                   │
│  │    0.20 × performanceScore   (Shadow Twin)          │                   │
│  │    0.10 × agentTrustScore    (historical)           │                   │
│  │                                                       │                   │
│  │  score ≥ threshold → MERGE ALLOWED                  │                   │
│  │  score <  threshold → BLOCKED + reason published     │                   │
│  └────────────────────────┬────────────────────────────┘                   │
│                            ▼                                                 │
│   🧠 SCRIBE fires → Failure Knowledge Graph updated                        │
│   Chaos findings → /.knowledge/bugs/                                        │
│   Security findings → /.knowledge/framework/                                │
└──────────────────────────────────────────────────────────────────────────────┘
                           │ Merge approved → event published
                           ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│  PHASE 4: SELF-EVOLUTION (Fighting Entropy)                                 │
│                                                                              │
│  ┌────────────────────────────────────────┐                                 │
│  │  improve-codebase-architecture skill   │                                 │
│  │  Runs on EVERY merge                   │                                 │
│  │  Shallow modules → wrap into Deep      │                                 │
│  │  Cyclomatic Complexity increase → BLOCK│                                 │
│  └───────────────────┬────────────────────┘                                 │
│                      ▼                                                       │
│  ┌────────────────────────────────────────┐                                 │
│  │  HALF-LIFE TIMER                       │                                 │
│  │  Every file gets a freshness score     │                                 │
│  │  Score decays as deps/patterns change  │                                 │
│  │  Threshold hit → Entropy Reversal Swarm│                                 │
│  │  (parallel Daytona/E2B microVMs,       │                                 │
│  │   each exploring refactor approach)    │                                 │
│  │  Winner = best static analysis score   │                                 │
│  └───────────────────┬────────────────────┘                                 │
│                      ▼                                                       │
│  ┌────────────────────────────────────────┐                                 │
│  │  SPEC DRIFT DETECTOR                   │                                 │
│  │  Compares current behavior vs          │                                 │
│  │  original acceptance criteria          │                                 │
│  │  (from Contextual Anchor)              │                                 │
│  │  Divergence even with passing tests    │                                 │
│  │  → spec drift incident → human review  │                                 │
│  └───────────────────┬────────────────────┘                                 │
│                      ▼                                                       │
│  🧠 SCRIBE fires → ADR + before/after in /.knowledge/codebase/             │
└──────────────────────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────────────────────┐
│  THE SCRIBE AGENT (always-on, fires at every phase)                         │
│                                                                              │
│  /.knowledge/                                                                │
│  ├── codebase/       ADRs, module maps, refactor history, half-life logs    │
│  ├── bugs/           Bug autopsies, fix patterns, root causes               │
│  ├── concepts/       Ubiquitous Language, design decisions, domain terms    │
│  ├── framework/      Third-party gotchas, security patterns, API quirks     │
│  ├── features/       Feature intent, acceptance criteria, spec history      │
│  └── general/        Model convergence findings, cross-project learnings    │
│                                                                              │
│  Format: Markdown + [[wikilinks]] (Obsidian-compatible)                     │
│  Confidence gate: provisional (1-2 observations) → confirmed (3+)          │
│  Graph centrality: high-centrality nodes → higher Merge Governor scrutiny  │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Agent Registry

| Agent | Role | Fires When | Output |
|---|---|---|---|
| **Advocate** | Proposes direct design | Issue opened | Design proposal |
| **Skeptic** | Challenges proposals | Advocate proposes | Objection list |
| **Arbiter** | Detects consensus/deadlock | Debate running | Contextual Anchor or deadlock question |
| **Implementer** | Writes code (TDD only) | Contextual Anchor exists | Vertical slice + passing tests |
| **Consensus Agent** | Compares model ASTs | Non-trivial function | Winning implementation |
| **Shadow Twin** | Replays prod traffic | PR opened | Economic yield delta |
| **Chaos Agent** | Injects failure modes | PR opened | Failure report |
| **Immune Agent** | Generates exploit payloads | Continuously | WAF rules + security PR |
| **Merge Governor** | Computes merge score | All validation done | MERGE / BLOCK decision |
| **Architecture Review** | Evaluates module depth | Refactor regression | Deep module recommendation |
| **Spec Drift Detector** | Compares behavior vs intent | Post-merge, continuously | Drift incident |
| **Entropy Reversal Swarm** | Parallel refactor exploration | Half-life threshold hit | Best refactored module |
| **Scribe** | Writes knowledge graph | Every phase, every event | /.knowledge notes |

---

## 5. The Knowledge Vault (Scribe Output Structure)

Every note follows:

```markdown
---
id: BUG-089
type: bug-autopsy
vault: bugs
created: 2026-05-03T14:22Z
agent: implementer-agent-7
confidence: 0.91
related: [[payment-service]], [[Order interface]], [[fix: optional chaining]]
tags: [race-condition, async, payment]
---

# [Title]
## What happened
## Root cause
## Fix applied
## Fix pattern → [[wikilink]]
## What to watch for
```

**Vaults and their trigger conditions:**

| Vault | Note types | Triggers |
|---|---|---|
| `codebase/` | ADR, module map, refactor log | Merge, architecture review, entropy swarm |
| `bugs/` | Bug autopsy, fix pattern | Red gate logic failure, chaos finding, production error |
| `concepts/` | Glossary entry, design decision | Stakeholder debate resolved term, Contextual Anchor generated |
| `framework/` | API gotcha, security pattern | Immune agent finding, model debate convergence |
| `features/` | Feature spec, acceptance criteria | Issue created, spec drift detected |
| `general/` | Cross-project learning, model insight | Model debate convergence, 3+ codebase observations |

**Confidence gate:**
- 1–2 observations → `status: unconfirmed` (provisional note)
- 3+ observations → `status: confirmed` (promoted, tag removed)
- Conflict with existing note → conflict note + wikilink, never overwrite

**Graph usage by Merge Governor:**
- High-centrality node (many incoming wikilinks) → scrutiny threshold increases
- The graph quantifies architectural blast radius that static analysis cannot

---

## 6. Sandbox Technology Decision

| Use case | Recommended | Why |
|---|---|---|
| Model Debate (parallel, short-lived) | **Daytona** | 27–90ms cold start, parallel isolation |
| Entropy Reversal Swarm (parallel, longer) | **E2B** | GPU passthrough, 14-day persistence, LangChain/CrewAI native |
| Shadow Twin (long session, full OS) | **Northflank** | Unlimited session duration, Kata Containers |
| Immune Agent (continuous, adversarial) | **E2B** | seccomp, Landlock LSM, auditd built-in |

**All sandboxes:** read-only access to codebase by default. Write access only granted to Implementer Agent, only inside the TDD loop.

---

## 7. Skills Mapping (mattpocock/skills)

```
npx skills@latest add mattpocock/skills/grill-me
npx skills@latest add mattpocock/skills/ubiquitous-language
npx skills@latest add mattpocock/skills/tdd
npx skills@latest add mattpocock/skills/improve-codebase-architecture
npx skills@latest add mattpocock/skills/design-an-interface
npx skills@latest add mattpocock/skills/diagnose
npx skills@latest add mattpocock/skills/zoom-out
npx skills@latest add mattpocock/skills/to-prd
npx skills@latest add mattpocock/skills/obsidian-vault
```

| Skill | AENS Phase | Agent that uses it |
|---|---|---|
| `grill-me` | Phase 1 | Skeptic Agent |
| `ubiquitous-language` | Phase 1 | Arbiter Agent → Scribe |
| `tdd` | Phase 2 | Implementer Agent |
| `improve-codebase-architecture` | Phase 4 | Architecture Review Agent |
| `design-an-interface` | Phase 1 | Advocate Agent |
| `diagnose` | Phase 2–3 | Chaos Agent, Immune Agent |
| `zoom-out` | Phase 1 | Arbiter (deadlock resolution) |
| `to-prd` | Phase 1 | Arbiter → Contextual Anchor |
| `obsidian-vault` | All phases | Scribe Agent |

---

## 8. Event Mesh Schema (CloudEvents format)

```json
{
  "specversion": "1.0",
  "type": "aens.phase1.contextual-anchor.created",
  "source": "/arbiter-agent",
  "id": "task-{issue-id}",
  "data": {
    "issue_id": "...",
    "anchor_path": "/.anchors/task-{id}.md",
    "deadlocked_items": [],
    "ubiquitous_language_path": "/.knowledge/concepts/..."
  }
}
```

**Core event types:**
- `aens.phase1.debate.started` → `aens.phase1.contextual-anchor.created`
- `aens.phase1.deadlock.detected` → (human review required)
- `aens.phase2.tdd.red` → `aens.phase2.tdd.green` → `aens.phase2.slice.committed`
- `aens.phase3.validation.passed` → `aens.phase3.merge.allowed` / `aens.phase3.merge.blocked`
- `aens.phase4.entropy.threshold-hit` → `aens.phase4.swarm.winner-selected`
- `aens.scribe.note.created` → `aens.scribe.note.promoted`

---

## 9. Merge Governor Formula

```
mergeScore = (testPassRate × 0.40)
           + (securityScore × 0.30)
           + (performanceScore × 0.20)
           + (agentTrustScore × 0.10)

threshold = 0.85  # configurable per repo risk profile

if mergeScore >= threshold → MERGE
if mergeScore <  threshold → BLOCK + publish reason event
```

**agentTrustScore** is a rolling average of the agent's last N merge scores. High-trust agents get more autonomy. Low-trust agents route through additional review. No human sets this — it emerges from history.

---

## 10. Contextual Anchor Template

```markdown
---
task_id: ISSUE-{n}
created_by: arbiter-agent
phase: 1-complete
---

# Contextual Anchor: {task title}

## Ubiquitous Language (this task only)
| Term | Definition | Must NOT be used as |
|---|---|---|
| User | authenticated human with session token | API caller |
| Order | confirmed transaction post-payment | cart, basket |

## Design Decisions
- [Decision]: [Why — the argument that won]
- [Decision]: [Why — the argument that won]

## Scope
**In scope:**
- ...

**Explicitly NOT in scope:**
- ...

## Edge Cases
**Resolved:**
- [case] → [resolution]

**Known unknowns (flagged for implementer):**
- [case] → implementer must stop and raise, not guess

## Acceptance Criteria
(Plain behavior — verifiable without reading code)
- [ ] Given X, when Y, then Z
- [ ] ...
```

---

## 11. Phased Build Plan

### Week 1–2: Foundation
- [ ] Install all 9 skills via `npx skills@latest add ...`
- [ ] Run `grill-me` manually on one real feature
- [ ] Run `ubiquitous-language` manually, produce first glossary
- [ ] Create `/.knowledge/` vault structure, connect to Obsidian locally

### Week 3–4: TDD Enforcement
- [ ] Wire `tdd` skill into CI (GitHub Actions)
- [ ] Block Implementer from `src/` without failing test
- [ ] Add Stability Snapshot check (hash passing suite post-refactor)
- [ ] Auto-raise Architecture Review issue on regression

### Month 2: Merge Governor v1
- [ ] Implement weighted merge score (testPassRate + basic SAST security scan)
- [ ] Publish merge events to pub/sub mesh (start with GitHub Actions events)
- [ ] Set initial `agentTrustScore = 0.70` for all agents (neutral baseline)
- [ ] Add Stakeholder Debate Sandbox (Advocate + Skeptic + Arbiter) as a CI job

### Month 2 (parallel): Shadow Twin
- [ ] Set up anonymized traffic replay using Northflank
- [ ] Define Economic Yield baseline metrics
- [ ] Add performanceScore to merge formula

### Month 3: Knowledge Graph + Chaos
- [ ] Wire Sentry → Failure Knowledge Graph (structured DB)
- [ ] Implement Scribe agent as event mesh subscriber
- [ ] Launch Chaos Agent (start with latency injection only)
- [ ] Chaos findings auto-populate `/.knowledge/bugs/`

### Month 3 (parallel): Immune Agent
- [ ] Set up adversarial sandbox (E2B)
- [ ] Define initial exploit payload library
- [ ] WAF rule synthesis on sandbox success
- [ ] Add securityScore to merge formula

### Month 4+: Evolution Layer
- [ ] Implement Half-Life Timer (file freshness scoring)
- [ ] Build Entropy Reversal Swarm (Daytona parallel VMs)
- [ ] Implement Spec Drift Detector
- [ ] Agent Reputation Scores → feed into agentTrustScore automatically
- [ ] Graph centrality → feed into Merge Governor scrutiny threshold

---

## 12. Tech Research Checklist (Do Before Building)

| Topic | What to verify | Where to look |
|---|---|---|
| **E2B SDK** | Python/TS SDK, sandbox lifecycle API, Docker MCP | https://e2b.dev/docs |
| **Daytona SDK** | Stateful session API, snapshot/pause/resume | https://github.com/daytonaio/daytona |
| **mattpocock/skills** | Full skill list, `write-a-skill` format to build custom skills | https://github.com/mattpocock/skills |
| **CloudEvents spec** | AsyncAPI schema for event contracts | https://cloudevents.io |
| **OpenTelemetry** | Distributed tracing across agent hops | https://opentelemetry.io |
| **Temporal.io** | Event-driven workflow orchestration (alternative to raw pub/sub) | https://temporal.io/docs |
| **AST comparison** | Python `ast` module, `tree-sitter` for multi-language AST diffing | https://github.com/tree-sitter/tree-sitter |
| **Cyclomatic complexity** | `radon` (Python), `complexity-report` (JS) | PyPI / npm |
| **pgvector** | Used in cdd-agent — relevant for Failure Knowledge Graph embeddings | https://github.com/pgvector/pgvector |
| **Obsidian Dataview** | Query the knowledge vault programmatically | https://blacksmithgu.github.io/obsidian-dataview |

---

## 13. What This Is Not

- Not a CI/CD pipeline with AI sprinkled in
- Not a code review bot
- Not a test generator

**What it is:** A codebase with a nervous system. One that senses intent, debates design, executes with mechanical discipline, validates against economic reality, defends itself against attack, and continuously reverses its own entropy.

The human is the Architect. The system is the Senior Engineering team that never sleeps, never forgets, and gets better with every merged PR.

---

*Generated: 2026-05-03 | Sources: mattpocock/skills (verified), E2B docs, Daytona docs, CloudEvents spec, Solace/Kafka pub-sub best practices*
