# PRD: Aha Signal Completion — `novel_term` & `test_pass_after_fail`

**Status:** Ready for implementation  
**Area:** `capture/aha-detect` · deterministic pipeline layer  

---

## Problem Statement

The wiki's deterministic aha pipeline declares four signals (`error_to_fix`,
`decision_verb`, `novel_term`, `test_pass_after_fail`) but only implements two.
This means two entire classes of session insight are silently dropped every time
a session ends:

1. **New domain vocabulary** — when a session introduces a term that doesn't
   exist anywhere in the knowledge base yet, nothing captures it. The concept
   evaporates unless the developer manually runs `wiki-learn`. Over time the
   knowledge base lags behind the project's evolving language.

2. **TDD cycle completions** — when a developer works in a red-green pattern
   (test fails → code written → test passes), the resolution event is the most
   informative moment of a feature session. It signals exactly *what was built*
   and *why it works now*. That event is currently invisible to the wiki.

Both gaps mean the knowledge base grows only from explicit decisions and
error-recovery patterns, missing the two most common modes of knowledge
creation: *conceptual vocabulary* and *test-verified correctness*.

---

## Solution

Implement the two missing signal detectors inside the aha detector module so
the full signal vocabulary becomes active. The pipeline, dry-run writer,
promoter, linker, and citation validator are already in place and require no
changes. Only the detector and its integration point into the pipeline need
updating.

**`novel_term`** — scan each prompt in the buffer for technical identifiers
that look like new domain vocabulary (backtick-wrapped code spans, CamelCase
multi-word phrases, `SCREAMING_SNAKE_CASE` constants) and are not already a
slug or alias in the current knowledge index. Emit one candidate per novel
term found, using the surrounding prompt sentence as evidence.

**`test_pass_after_fail`** — apply the same consecutive-failure-to-success
logic as `error_to_fix`, but scoped exclusively to test-runner tool names
(`test`, `vitest`, `jest`, `pytest`, `cargo`, `mocha`, `rspec`). The passing
tool call's digest becomes the evidence, and `evidencePid` points to the
earliest preceding failure in the same test-tool family.

All surviving candidates flow through the existing quality gate (≥20
non-whitespace chars of evidence), the linker, the dry-run writer, and —
when mode is `fix` or `feature` — the promoter. No new downstream machinery
is needed.

---

## User Stories

1. As a developer working on a new module, I want novel domain terms I coin in
   prompts to be automatically captured as wiki candidates, so that the knowledge
   base stays current with the project's evolving vocabulary without manual
   `wiki-learn` calls.

2. As a developer, I want the aha pipeline to detect when I introduce a new
   camelCase or snake_case identifier in a prompt that doesn't already exist in
   the knowledge index, so that concept stubs are created without me remembering
   to log them.

3. As a developer, I want the aha pipeline to detect the moment a test suite
   transitions from failing to passing within a session, so that the working
   solution is automatically proposed as a knowledge candidate.

4. As a developer practising TDD, I want the test-pass event to carry the
   passing tool call's output digest as its evidence, so that the dry-run file
   describes what changed rather than just that a test ran.

5. As a developer, I want `novel_term` detection to skip terms that are already
   in the knowledge index as slugs or aliases, so that the dry-run folder is
   not cluttered with concepts already documented.

6. As a developer, I want `novel_term` candidates to include the surrounding
   sentence from the prompt as evidence, so that promoter-written articles have
   enough context to be useful.

7. As a developer, I want both new signals to obey the existing 20-character
   quality gate, so that trivial buffer noise (one-word identifiers, short
   digests) does not generate dry-run files.

8. As a developer, I want `test_pass_after_fail` to deduplicate on `evidencePid`
   — emitting at most one candidate per failing test run — so the dry-run folder
   doesn't accumulate one file per subsequent successful test call.

9. As a developer, I want `novel_term` to extract terms from backtick-wrapped
   code spans in prompts first, since those are the highest-confidence signals
   that the speaker is naming something concrete.

10. As a developer, I want `novel_term` to also extract CamelCase multi-word
    entities from plain prose in prompts, so that terms introduced without
    backticks (e.g., "PortsFirstDesign", "SessionEndHook") are also captured.

11. As a developer, I want `SCREAMING_SNAKE_CASE` constants referenced in prompts
    to be captured as novel-term candidates, since they frequently represent
    configuration keys or error codes that deserve wiki articles.

12. As a developer, I want `novel_term` evidence to be capped at 200 characters
    matching the other signals, so dry-run files remain consistently sized.

13. As a developer, I want both new signal types to produce valid dry-run files
    that pass citation validation through the existing linker and citation-checker,
    so that promotion decisions are made on the same quality basis as existing
    signals.

14. As a developer, I want the promoter to treat `novel_term` candidates from
    `feature` or `fix` sessions as promotable concept stubs, so that new
    vocabulary is folded into the knowledge base during feature work.

15. As a developer, I want `test_pass_after_fail` to recognise the common test
    tool names used in both JS/TS projects (vitest, jest, mocha) and Rust
    projects (cargo), so that the signal works across the languages this wiki
    is already used with.

16. As a developer, I want the `detect()` function to accept the knowledge index
    as an optional parameter so that callers which have already built the index
    (as the pipeline does) can pass it in without redundant I/O, while callers
    in tests can omit it and receive reasonable behaviour.

17. As a developer, I want `novel_term` to silently skip the index-lookup step
    when no index is provided (treating all terms as potentially novel), so that
    unit tests can exercise the term-extraction logic without loading the file
    system.

18. As a developer, I want the full pipeline end-to-end result to include
    `novel_term` and `test_pass_after_fail` candidates in its `candidates` array
    and associated `dryRunFiles`, so that the pipeline result is accurate for
    reporting and downstream consumers.

---

## Implementation Decisions

### 1. Extend `detect()` with an optional KnowledgeIndex parameter

The `detect()` function signature becomes:

```typescript
detect(buffer: BufferEntry[], mode: Mode, index?: KnowledgeIndex): AhaCandidate[]
```

This is backward-compatible. The pipeline already builds the index before
calling `detect()` and passes it in. Unit tests can omit it, in which case
`novel_term` treats every extracted term as novel (no deduplication). The
two existing detectors (`errorToFix`, `decisionVerb`) ignore the index entirely.

### 2. `novel_term` — term extraction strategy (three tiers, priority order)

Terms are extracted from `prompt` entries in three tiers, stopping per-entry
when at least one term is found:

1. **Backtick spans** — all `` `foo` `` and `` `foo bar` `` spans. Highest
   confidence; the speaker is deliberately naming something.
2. **CamelCase multi-word entities** — runs of two or more capitalised words
   (e.g. `SessionEndHook`, `PortsFirstDesign`). Matches sequences like
   `[A-Z][a-z0-9]+` repeated 2+ times.
3. **SCREAMING_SNAKE_CASE** — words matching `[A-Z][A-Z0-9_]{2,}`. Skipped
   when shorter than 3 characters.

After extraction, each term is normalised to its slug form
(`toLowerCase().replace(/[^a-z0-9]+/g, '-')`) and checked against the index
slugs and aliases. Terms already in the index are silently dropped. The
remaining novel terms each emit one candidate with `evidencePid === pid`
(same as `decision_verb`) and evidence drawn from the enclosing sentence
(the full prompt if no sentence boundary is found), capped at 200 chars.

### 3. `test_pass_after_fail` — test-runner family recognition

A tool call belongs to the test-runner family when its `toolName` matches
the regex `/(^|_)(test|vitest|jest|mocha|pytest|cargo|rspec)($|_)/i` or equals
one of those names case-insensitively. The deduplication logic is identical
to `errorToFix` — `seenFailures` prevents emitting more than one candidate per
failing test invocation. Evidence comes from the passing call's `digest`.

### 4. Pipeline passes the index into `detect()`

The pipeline builds the knowledge index before calling `detect()` (it already
does this for the linker step). The index is threaded from the pipeline call
into `detect()` so `novel_term` can do its deduplication check. No additional
I/O is introduced.

### 5. No changes to dry-run writer, promoter, linker, or citation validator

All existing downstream stages treat `AhaCandidate` uniformly by `signal` string.
The two new signal values are valid `AhaSignal` literals and will flow through
unchanged. The promoter's mode gate (`fix`, `feature`) applies as-is.

### 6. Quality gate is unchanged

The existing `MIN_EVIDENCE_LEN = 20` filter applies after all four detectors
run. Single-character backtick spans and very short digests will be filtered
out without reaching the dry-run stage.

---

## Testing Decisions

**What makes a good test here:** test the *output shape and content* of `detect()`
given a crafted buffer — not the internal extraction regex or the loop structure.
Assert on `signal`, `evidence` substring, `pid`, `evidencePid`, and that
deduplication rules hold. Do not assert on specific regex strings or internal
normalisation helpers.

**Modules to test:**

- **`aha-detect`** — primary test target. Add cases to the existing
  `aha-detect.test.ts` suite for:
  - `novel_term` emitted for a backtick-wrapped term absent from the index
  - `novel_term` suppressed when the term already exists in the index
  - `novel_term` emitted for a CamelCase entity absent from the index
  - `novel_term` quality gate: short single-letter spans drop out
  - `test_pass_after_fail` emitted when a test tool fails then succeeds
  - `test_pass_after_fail` deduplicated (one candidate per failing test call)
  - `test_pass_after_fail` not emitted for non-test tool pairs
  - combined buffer: all four signals can coexist in one `detect()` call

- **`pipeline`** — the existing `pipeline.test.ts` and `pipeline-p2.test.ts`
  suites cover end-to-end behaviour. Add one case confirming that a buffer
  containing a novel term produces a non-empty `candidates` array and a
  corresponding `dryRunFiles` entry.

**Prior art:** `tests/aha-detect.test.ts` (existing structure and helpers),
`tests/pipeline-p2.test.ts` (end-to-end pipeline with index involvement),
`tests/promoter.test.ts` (signal-based promotion gating). All tests use
Vitest with no mocking framework — follow the same `vi.fn()`-free pattern
where pure functions are tested by input/output.

---

## Out of Scope

- **LLM confirmation of novel terms** — the wiki already has a downstream
  compile step that synthesises articles from daily logs. Novel-term candidates
  are a capture signal; they feed the dry-run folder and may be promoted as
  concept stubs, but a dedicated LLM "is this really a novel concept?" pass is
  not in scope here.
- **Additional aha signals** beyond `novel_term` and `test_pass_after_fail`
  (e.g. `milestone_reached`, `pr_merged`).
- **Changes to the classifier** — mode classification is unchanged.
- **Changes to the promoter** — the promoter's mode gate already handles both
  new signal types correctly.
- **Retroactive re-processing** of historical buffer files to find novel terms
  that were missed before this feature ships.
- **Cross-session deduplication** — if the same novel term appears in two
  different sessions, both produce candidates. Wiki compile handles merging
  at the article level.

---

## Further Notes

- The `novel_term` signal deliberately has lower precision than `error_to_fix`
  (which requires a clean failure→success pair). It will produce false
  positives on common technical words that the developer hasn't chosen to
  document. The quality gate and the promoter's mode filter together act as a
  first-pass noise reducer, but the real filter is the downstream compile step
  where the LLM decides whether a candidate deserves a full article.
- The index lookup inside `novel_term` uses the same `KnowledgeIndex` type
  that the linker already uses — it's a `Map<slug, KnowledgeEntry>` where each
  entry carries `aliases: string[]`. Term normalisation should match the linker's
  `normalizeEntityTerm` behaviour exactly to avoid asymmetric slug comparisons.
- The test-runner family regex should be maintained as a named constant in the
  module so it's easy to extend when new test frameworks (e.g. `bun test`,
  `uvu`) need to be recognised.
