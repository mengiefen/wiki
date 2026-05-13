# PRD: Post-Recording Follow-Up Wizard & AI Planner

## Overview

After the user presses `q` to end a voime recording session, a polished interactive
follow-up wizard launches **inside the same terminal** (ratatui alt-screen). It asks
a short sequence of questions, optionally captures extra context via **voice or keyboard**,
calls the existing `voime-llm` LLM client to synthesise a structured markdown plan, and
saves it to `~/.plans/<project>/<YYYY-MM-DD>.md`.

---

## Goals

| Goal | Priority |
|---|---|
| Zero context-switching — wizard stays in the ratatui alt-screen | P0 |
| Polished UX matching Claude Code / Copilot CLI aesthetic | P0 |
| Voice input as a first-class alternative for the free-text step | P0 |
| Single LLM call for plan synthesis (minimal agentic overhead) | P0 |
| Plans persist to `~/.plans/` in structured markdown | P0 |
| `cargo test --workspace` stays green, zero warnings | P0 |

---

## User Flow

```
[Session ends — user presses q]
          │
          ▼
┌─────────────────────────────────────────┐
│  Step 1: "Continue planning?" [Y/n]     │
│   N ──► exit (no change to current UX)  │
│   Y ──► Step 2                          │
└─────────────────────────────────────────┘
          │
          ▼
┌─────────────────────────────────────────┐
│  Step 2: "Specific project?" [y/N]      │
│   N ──► project = untitled, Step 4      │
│   Y ──► Step 3                          │
└─────────────────────────────────────────┘
          │
          ▼
┌─────────────────────────────────────────┐
│  Step 3: "Project path:"                │
│   tui-input single-line with cursor     │
│   Enter ──► Step 4                      │
└─────────────────────────────────────────┘
          │
          ▼
┌─────────────────────────────────────────┐
│  Step 4: Additional context             │
│   [K] type  /  [V] voice               │
│   tui-textarea multi-line OR mic record │
│   Ctrl-D / Esc ──► Step 5              │
└─────────────────────────────────────────┘
          │
          ▼
┌─────────────────────────────────────────┐
│  Step 5: Generating plan… (spinner)     │
│   LLM call via voime-llm               │
│   Save ~/.plans/<project>/<date>.md     │
│   Show path + first 10 lines of plan   │
└─────────────────────────────────────────┘
```

---

## Wizard UI Design

Three sources combined:
- **Zeroclaw `RatatuiUi`** — six-region layout, `InputPrompt` widget, `wait_key()`, suspend/resume
- **tui-input** — single-line cursor + scroll for the path step
- **Warp block model** — completed steps collapse/dim; active step is the only "live" block

### Layout (six-region — from zeroclaw `onboarding.rs`)

```
┌───────────────────────────────────────────────┐
│  BREADCRUMB (1 row) — "voime › Plan"          │
├───────────────────────────────────────────────┤
│  COMPLETED STEPS (fill, DIM)                  │  each done step shrinks to 1 summary row
├───────────────────────────────────────────────┤
│  HELP TEXT (0–3 rows)                         │  description of the active step
├───────────────────────────────────────────────┤
│  ACTIVE INPUT (1–6 rows)                      │  the current prompt + widget
├───────────────────────────────────────────────┤
│  STATUS (1 row) — spinner / voice indicator   │
├───────────────────────────────────────────────┤
│  HINTS (1 row) — Enter=confirm  Esc=back      │
└───────────────────────────────────────────────┘
```

### Step progression — Warp block model

Each confirmed step collapses to a single **dim summary line** (like Warp blocks after
execution), so the user always sees the full decision trail above the active input:

```
  ✓  Plan next steps?         yes              ← collapsed, DIM
  ✓  Specific project?        yes              ← collapsed, DIM
  ✓  Project path:            ~/uV/.../wiki    ← collapsed, DIM
  ┌─ Additional context ──────────────────────┐
  │  cursor here…                             │  ← ACTIVE block, full colour
  └───────────────────────────────────────────┘
```

### Widgets per step

| Step | Widget | Source |
|---|---|---|
| 1 & 2 — y/n confirm | `◆  Question? [Y/n]  ▊` inline styled span | zeroclaw `InputPrompt` |
| 3 — project path | `tui-input` `Input` struct, `visual_scroll`, `set_cursor_position` | tui-input crate |
| 4 — extra context | `tui-textarea` `TextArea`: multi-line, vim keys, Ctrl-D to submit | tui-textarea crate |
| 4v — voice mode | suspend alt-screen → Pipeline → resume → pre-fill buffer | Warp CLI rich-input pattern |
| 5 — generating | `⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏` braille spinner + "Generating plan…" | zeroclaw `draw_idle()` |

**Colour palette:** reuses palette constants from `tui.rs` (`BLUE`, `CYAN`, `GREEN`, `DIM`, `WHITE`).

---

## Architecture

Three crates — clear separation of concerns:

```
voime-llm/        — provider trait + tool types (UPDATED: add complete_with_tools)
voime-runtime/    — NEW: agentic loop + tools + planner (adapted from zeroclaw-runtime)
voime-main/       — TUI binary (UPDATED: followup wizard, wire-up, tui return type)
voime-api/        — existing REST/WS API (unchanged for this feature)
```

Workspace dependency graph:
```
voime-main  ──► voime-runtime ──► voime-llm
voime-main  ──► voime-llm
voime-api   ──► voime-llm         (no change)
```

---

### `voime-llm` changes (crate update)

**New `src/tool_types.rs`** — lifted verbatim from `zeroclaw-api/src/tool.rs` + `provider.rs`:

```rust
pub struct ToolSpec { pub name: String, pub description: String, pub parameters: serde_json::Value }
pub struct ToolCall { pub id: String, pub name: String, pub arguments: String }
pub struct ChatResponse { pub text: Option<String>, pub tool_calls: Vec<ToolCall> }
impl ChatResponse { pub fn has_tool_calls(&self) -> bool { !self.tool_calls.is_empty() } }

// Multi-turn history enum — mirrors zeroclaw-api ConversationMessage
pub enum ConversationMessage {
    User(String),
    System(String),
    Assistant { text: Option<String>, tool_calls: Vec<ToolCall> },
    ToolResult { tool_call_id: String, content: String },
}
```

**Updated `src/provider.rs`** — add `complete_with_tools()` with default fallback:

```rust
async fn complete_with_tools(
    &self, messages: &[ConversationMessage], tools: &[ToolSpec],
) -> Result<ChatResponse> {
    // Default: ignore tools, just call complete() — existing providers still work
    let simple: Vec<LlmMessage> = messages.iter().filter_map(conv_to_llm).collect();
    let text = self.complete(simple).await?;
    Ok(ChatResponse { text: Some(text), tool_calls: vec![] })
}
```

**Updated `src/client.rs`** — `OpenAiCompatClient` real tool-calling via raw reqwest path.
The existing `complete_raw()` already uses `reqwest` directly — extend it:

OpenAI `/v1/chat/completions` tool-calling wire format (verified context7):
- Request: `tools: [{ "type": "function", "function": { name, description, parameters } }]`, `"tool_choice": "auto"`
- Response: `choices[0].message.tool_calls[0] = { id, type, function: { name, arguments } }`
- Tool result: `{ "role": "tool", "tool_call_id": "…", "content": "…" }`
- Assistant with calls: `{ "role": "assistant", "tool_calls": […] }`

---

### `voime-runtime/` — new crate

```
voime-runtime/
├── Cargo.toml
└── src/
    ├── lib.rs
    ├── agent/
    │   ├── mod.rs         re-exports
    │   ├── loop_.rs       bounded agentic loop (zeroclaw pattern, MAX=5)
    │   └── dispatch.rs    tool execution dispatcher (always_allow)
    ├── tools/
    │   ├── mod.rs
    │   ├── read_file.rs   path-sandboxed file reader (zeroclaw FileReadTool)
    │   ├── list_files.rs  glob listing ≤50 results
    │   └── grep_search.rs ripgrep-style search ≤20 matches
    └── planner/
        ├── mod.rs         LlmPlanner struct, run(), save()
        └── prompt.rs      SYSTEM_PROMPT const
```

**`agent/loop_.rs`** — adapted from `zeroclaw-runtime/src/agent/loop_.rs`:
```rust
const MAX_ITERATIONS: usize = 5;

for _ in 0..MAX_ITERATIONS {
    let resp = client.complete_with_tools(&msgs, &specs)?;   // block_on internally
    if !resp.has_tool_calls() { break; }
    msgs.push(ConversationMessage::Assistant { text: resp.text.clone(), tool_calls: resp.tool_calls.clone() });
    for tc in &resp.tool_calls {
        let result = dispatch(&tools, tc, project_root)?;   // always_allow
        msgs.push(ConversationMessage::ToolResult { tool_call_id: tc.id.clone(), content: result });
    }
}
```

**`planner/mod.rs`**:
```rust
pub struct LlmPlanner<'a> { client: &'a dyn LlmProvider, project_path: Option<&'a Path> }
impl LlmPlanner<'_> {
    pub fn run(&self, transcript: &str, extra: &str) -> Result<String>
    pub fn save(&self, plan: &str, project_name: &str) -> Result<PathBuf>
    //          → ~/.plans/<project_name>/<YYYY-MM-DD>.md
}
```

**Cargo.toml deps:**
```toml
[dependencies]
voime-llm  = { path = "../voime-llm" }
anyhow     = "1"
serde_json = "1"
tokio      = { version = "1", features = ["rt"] }
chrono     = "0.4"
dirs       = "6"
glob       = "0.3"
```

---

### `voime-main` changes

**`src/tui.rs`** — return `Vec<Utterance>` instead of `()`.

**`src/followup.rs`** — NEW: wizard TUI only (delegates planning to `voime_runtime::planner`).

```rust
pub fn run_followup(utterances: Vec<Utterance>, llm_client: Option<&dyn LlmProvider>) -> Result<()>
```

State machine: `enum Step { Confirm, HasProject, ProjectPath, ExtraContext, Generating, Done }`

Each step: blocking draw → `crossterm::event::read()` → transition.
Six-region layout from zeroclaw `onboarding.rs` pattern.

**`src/main.rs`** — wire `run_followup` after `run_live`.

**`Cargo.toml` additions:**
```toml
voime-runtime = { path = "../voime-runtime" }
tui-input     = { version = "0.10", features = ["crossterm"] }
tui-textarea  = { version = "0.7" }
```

---

## Voice Input for Step 4

When user presses `[v]` in the extra-context step:
1. Wizard suspends ratatui (disable raw mode, leave alt screen)
2. Prints: `🎤 Recording… press Ctrl-C or wait for silence`
3. Runs `Pipeline::new(vad, transcriber).run(16_000)?` with `silence_ms=4000, max_secs=30`
4. Re-enables raw mode, re-enters alt screen
5. Returned transcript is pre-filled into the textarea buffer; user can edit before confirming

Requires: wizard receives `Arc<VadIter>` + `Arc<dyn Transcriber>` from caller.

---

## File Summary

| File | Crate | Action | Notes |
|---|---|---|---|
| `src/tool_types.rs` | `voime-llm` | **Create** | `ToolSpec`, `ToolCall`, `ChatResponse`, `ConversationMessage` — from zeroclaw-api |
| `src/provider.rs` | `voime-llm` | Edit | Add `complete_with_tools()` default method |
| `src/client.rs` | `voime-llm` | Edit | Implement real tool-calling via raw reqwest |
| `src/lib.rs` | `voime-llm` | Edit | Re-export new types |
| `Cargo.toml` | `voime-runtime` | **Create** | New crate manifest |
| `src/lib.rs` | `voime-runtime` | **Create** | Module tree |
| `src/agent/loop_.rs` | `voime-runtime` | **Create** | Bounded loop (zeroclaw, MAX=5) |
| `src/agent/dispatch.rs` | `voime-runtime` | **Create** | Tool dispatcher |
| `src/tools/read_file.rs` | `voime-runtime` | **Create** | File reader (zeroclaw sandboxing) |
| `src/tools/list_files.rs` | `voime-runtime` | **Create** | Glob listing ≤50 |
| `src/tools/grep_search.rs` | `voime-runtime` | **Create** | Pattern search ≤20 |
| `src/planner/mod.rs` | `voime-runtime` | **Create** | `LlmPlanner`, `run()`, `save()` |
| `src/planner/prompt.rs` | `voime-runtime` | **Create** | `SYSTEM_PROMPT` const |
| `Cargo.toml` | `voime-main` | Edit | Add `voime-runtime`, `tui-input`, `tui-textarea` |
| `src/tui.rs` | `voime-main` | Edit | Return `Vec<Utterance>` |
| `src/followup.rs` | `voime-main` | **Create** | Six-region wizard TUI |
| `src/main.rs` | `voime-main` | Edit | Wire `run_followup` after `run_live` |
| `src/lib.rs` | `voime-main` | Edit | Register `followup` module |
| `Cargo.toml` | workspace | Edit | Add `voime-runtime` to members |

---

## Tasks

### T1 · `voime-llm-tool-types`
Create `voime-llm/src/tool_types.rs` — types lifted from zeroclaw-api and adapted:
- `ToolSpec { name, description, parameters: serde_json::Value }`
- `ToolCall { id, name, arguments }`
- `ChatResponse { text, tool_calls }` + `has_tool_calls()`
- `ConversationMessage` enum: `User`, `System`, `Assistant { text, tool_calls }`, `ToolResult { tool_call_id, content }`

Update `provider.rs`: add `complete_with_tools(&[ConversationMessage], &[ToolSpec]) -> Result<ChatResponse>` with default fallback.

Update `client.rs`: implement real tool-calling on `OpenAiCompatClient` via raw reqwest. Wire format (OpenAI spec): `tools` array with `type=function`, `tool_choice: "auto"`, parse `message.tool_calls`, send results as `role: "tool"`.

Update `lib.rs`: re-export new public types.

**Acceptance:** `cargo check -p voime-llm` zero errors. All existing tests pass.

---

### T2 · `voime-runtime-crate`
Create `voime-runtime/` crate from scratch. Add to workspace `Cargo.toml` members.

**`agent/loop_.rs`** (adapted from zeroclaw-runtime, MAX_ITERATIONS=5):
- `run(initial_messages, project_root) -> Result<String>` — bounded loop, always_allow dispatch

**`tools/`** (path-sandboxing from zeroclaw `FileReadTool`):
- `read_file` — `..` rejected, 8 KB cap
- `list_files` — glob, ≤50 results
- `grep_search` — ≤20 matches

**`planner/mod.rs`**:
- `LlmPlanner { client, project_path }` wraps `AgentLoop`
- `run(transcript, extra) -> Result<String>`
- `save(plan, project_name) -> Result<PathBuf>` → `~/.plans/<name>/<YYYY-MM-DD>.md`; appends if exists

**Acceptance:** `cargo check -p voime-runtime` zero errors. Tests: `test_planner_save_path`, `test_read_file_dotdot_rejected`, `test_agent_loop_terminates_on_no_tools`.

---

### T3 · `change-run-live-return-type`
Change `voime-main/src/tui.rs`: `run_live() -> Result<Vec<Utterance>>`. Return `app.utterances`.
Update call site in `main.rs` to capture utterances.

**Acceptance:** `cargo check -p voime` zero errors. Existing tests pass.

---

### T4 · `create-followup-wizard`
Create `voime-main/src/followup.rs`:
- `run_followup(utterances: Vec<Utterance>, llm: Option<&dyn LlmProvider>) -> Result<()>`
- `enum Step { Confirm, HasProject, ProjectPath, ExtraContext, Generating, Done }`
- Six-region layout (zeroclaw pattern); palette from `tui.rs`
- Step 1+2: y/n inline; Step 3: `tui-input`; Step 4: `tui-textarea` + `[v]` voice; Step 5: spinner → preview
- Delegates to `voime_runtime::planner::LlmPlanner`

**Acceptance:** All steps navigate without panic; voice mode suspends/resumes cleanly.

---

### T5 · `add-deps-wire-main`
- Workspace `Cargo.toml`: add `voime-runtime` to members
- `voime-main/Cargo.toml`: add `voime-runtime`, `tui-input = "0.10"`, `tui-textarea = "0.7"`
- `voime-main/src/lib.rs`: `pub mod followup;`
- `voime-main/src/main.rs`: wire `run_followup` after `run_live` in `ModeArg::Live` branch

**Acceptance:** `voime live` → `q` → wizard launches.

---

### T6 · `tests`
- `voime-llm`: `test_complete_with_tools_fallback` — default impl returns text, no tool_calls
- `voime-runtime`: `test_planner_save_path`, `test_read_file_dotdot_rejected`, `test_loop_terminates`
- `voime-main`: `test_step_transitions` — state machine Confirm(n)→Done; full happy path

**Acceptance:** All pass, no `#[ignore]`, zero warnings.

---

### T7 · `cargo-test-workspace-green`
Run `cargo test --workspace` from `.llm-wiki/`. Zero failures, zero warnings.

---

## What We Grab From Each Source

### From Zeroclaw (local at `.llm-wiki/docs/inspirations/zeroclaw/`)

**Provider structs — verbatim lift from `zeroclaw-api/src/provider.rs`:**
These have zero external deps beyond `serde` and `async_trait`, which voime-llm already uses.
Copy them into a new `voime-llm/src/tool_types.rs`:

```rust
// Lifted directly from zeroclaw-api/src/provider.rs
pub struct ToolCall { pub id: String, pub name: String, pub arguments: String }
pub struct ChatResponse { pub text: Option<String>, pub tool_calls: Vec<ToolCall> }
```

Then extend voime-llm's existing `LlmProvider` trait with one new method:
```rust
async fn complete_with_tools(
    &self,
    messages: Vec<LlmMessage>,
    tools: &[ToolSpec],
) -> Result<ChatResponse>;
```

**Agent loop — adapted from `zeroclaw-runtime/src/agent/loop_.rs`:**
Zeroclaw's loop uses `DEFAULT_MAX_TOOL_ITERATIONS = 10`, a `CancellationToken`, and a
full observer system. Our version strips it down to what matters for plan generation:

```rust
// Adapted from zeroclaw-runtime/src/agent/loop_.rs
const MAX_ITERATIONS: usize = 5;
let mut messages = vec![initial_user_message(...)];
for _ in 0..MAX_ITERATIONS {
    let response = client.complete_with_tools(&messages, &PLANNER_TOOLS).await?;
    if !response.has_tool_calls() { break; }               // end_turn equivalent
    messages.push(assistant_turn(&response));
    let results = execute_tools(&response.tool_calls, project_path)?;
    messages.push(tool_results_turn(results));
}
```

**File tool — adapted from `zeroclaw-runtime/src/tools/file_read.rs`:**
Zeroclaw's `FileReadTool` has full workspace sandboxing and `MAX_FILE_SIZE_BYTES = 10 MB`.
Our planner only needs read-only access so we adapt the path-resolution logic (strip `..`,
resolve relative to project root) but drop the `SecurityPolicy` struct:

```rust
// Simplified from zeroclaw-runtime/src/tools/file_read.rs
fn execute_read_file(path: &str, project_root: &Path) -> Result<String> {
    // Same `..` check and path resolution as zeroclaw
    // Truncate at 8 KB (smaller budget than zeroclaw's 10 MB — plan context is tight)
}
```

**`ToolSpec` definition — from `zeroclaw-api/src/tool.rs`:**
Used to pass tool schemas to the LLM in the `complete_with_tools()` call.

---

### From Warp GitHub (`warpdotdev/warp`, `resources/bundled/skills/claude-api/`)

Warp's agentic loop pattern (from their skill docs, language-agnostic):
- `stop_reason == "end_turn"` → done
- `stop_reason == "tool_use"` → execute tools, feed results back as user message
- `stop_reason == "pause_turn"` → server hit tool limit, re-send to continue

We mirror this as `response.has_tool_calls()` (false = end_turn, true = tool_use).
The `pause_turn` case does not apply since we're calling a local voime-llm endpoint.

Warp's **tool permission policy** (`managed-agents-tools.md`):
```json
{ "name": "read_file", "permission_policy": { "type": "always_allow" } }
```
All planner tools are `always_allow` (read-only, bounded) — no confirmation prompts.

---

## Context7 & Source References

| Source | What we use |
|---|---|
| `zeroclaw-api/src/provider.rs` | `ToolCall`, `ChatResponse`, `Provider` trait shape |
| `zeroclaw-runtime/src/agent/loop_.rs` | Agentic loop skeleton, `MAX_TOOL_ITERATIONS` |
| `zeroclaw-runtime/src/tools/file_read.rs` | Path sandboxing, size cap pattern |
| `warpdotdev/warp` (GitHub skills) | Agentic loop protocol, tool permission model |
| `/sayanarijit/tui-input` | `Input` struct, visual cursor, scroll for path step |
| `zeroclaw-tui/src/onboarding.rs` | Six-region layout, `wait_key()`, suspend/resume |
| `zeroclaw-tui/src/widgets.rs` | `InputPrompt` widget (`◆ … ▊`), hint constants |
| `voime-llm/src/provider.rs` | Existing `LlmProvider` we extend with tool calling |
| `voime-main/src/pipeline.rs` | `Pipeline::run()` for inline voice capture |

---

## Open Questions

1. Should the wizard offer to open the saved plan in `$EDITOR` after saving?
2. Should multiple voice clips be concatenated into the textarea (append mode)?
3. Should project scanning include `.git/config` to auto-detect project name?
4. Is a 30-second voice recording cap sufficient for step 4?
