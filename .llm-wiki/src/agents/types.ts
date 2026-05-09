/**
 * Agent Memory — shared TypeScript types
 *
 * Single source of truth for all interfaces used across adapters,
 * the memory database, query helpers, and context builders.
 */

/** Supported AI coding agents. */
export type AgentName = 'claude' | 'codex' | 'gemini' | 'copilot';

/** Canonical event kinds stored in memory_events. */
export type EventKind =
  | 'user_message'
  | 'assistant_message'
  | 'tool_call'
  | 'tool_result'
  | 'thinking'
  | 'error';

/**
 * One agent session (one continuous conversation with an AI tool).
 * Maps to the memory_sessions table.
 */
export interface MemorySession {
  /** Unique session identifier (UUID from the agent's native format). */
  readonly id: string;
  /** Which agent produced this session. */
  readonly agent: AgentName;
  /** Project identifier from the .harness file. */
  readonly project_id: string;
  /** Absolute path to the project root at the time of the session. */
  readonly project_path: string;
  /** Session start time as Unix milliseconds. */
  readonly started_at: number;
  /** Session end time as Unix milliseconds (null while session is open). */
  readonly ended_at?: number;
  /** LLM model name (e.g. "claude-opus-4-5", "gpt-4o"). */
  readonly model?: string;
  /** Git commit SHA at the time the session started. */
  readonly git_sha?: string;
  /** Git branch name at the time the session started. */
  readonly git_branch?: string;
  /** Truncated first user message — used as session summary in context XML. */
  readonly first_prompt?: string;
}

/**
 * One captured event within a session (message, tool call, etc.).
 * Maps to the memory_events table.
 */
export interface MemoryEvent {
  /** Foreign key to memory_sessions.id. */
  readonly session_id: string;
  /** Monotonically increasing sequence number within a session. */
  readonly seq: number;
  /** Event timestamp as Unix milliseconds. */
  readonly ts: number;
  /** Canonical event kind. */
  readonly kind: EventKind;
  /** "user" | "assistant" (for message events). */
  readonly role?: string;
  /** Text content of the message or result. Capped at 8 000 chars. */
  readonly content?: string;
  /** Tool name for tool_call / tool_result events. */
  readonly tool_name?: string;
  /** Serialised tool input arguments. Capped at 4 000 chars. */
  readonly tool_input?: string;
  /** Serialised tool output / result. Capped at 4 000 chars. */
  readonly tool_output?: string;
  /** Model's internal reasoning / thinking text. Capped at 4 000 chars. */
  readonly thinking?: string;
}

/**
 * Per-adapter watermark — tracks ingestion progress so we never
 * re-process events on subsequent collect runs.
 * Maps to the memory_watermarks table.
 */
export interface AdapterWatermark {
  /** Adapter name — same values as AgentName. */
  readonly adapter: AgentName;
  /** Path or identifier of the last fully-processed source file. */
  readonly last_file: string;
  /** Byte offset within last_file (0 = whole file processed). */
  readonly last_offset: number;
  /** When this watermark was last updated (Unix ms). */
  readonly updated_at: number;
}

/**
 * Contents of the .harness file at the project root.
 * Written once by `memory-init` and read by all adapters.
 */
export interface MemoryConfig {
  /** Short identifier derived from the project root directory name. */
  project_id: string;
  /** Human-readable project name. */
  project_name: string;
  /** Relative path from project root to the SQLite database file. */
  memory_db: string;
  /** ISO 8601 date when the project was initialised. */
  created_at: string;
  /** Schema version — bump when breaking changes are made. */
  version: number;
}

/**
 * Summary returned by each adapter after an ingest run.
 */
export interface MemoryIngestResult {
  /** Which adapter produced this result. */
  readonly adapter: AgentName;
  /** Number of new sessions written to the database. */
  readonly sessions_added: number;
  /** Number of new events written to the database. */
  readonly events_added: number;
  /** Number of source files / items that were skipped (already ingested). */
  readonly skipped: number;
  /** Error message if the adapter failed; undefined on success. */
  readonly error?: string;
}

/**
 * One row returned by an FTS5 full-text search query.
 */
export interface FtsResult {
  /** Session that contains the matching event. */
  readonly session_id: string;
  /** Row ID of the matching event in memory_events. */
  readonly event_id: number;
  /** FTS5-generated snippet with match highlighted. */
  readonly snippet: string;
  /** Agent that produced the session. */
  readonly agent: AgentName;
  /** Event timestamp as Unix milliseconds. */
  readonly ts: number;
  /** EventKind of the matching event. */
  readonly kind: string;
  /** Tool name — only set for tool_call / tool_result events. */
  readonly tool_name?: string;
  /** Main text content of the event. */
  readonly content?: string;
  /** Tool input arguments (JSON). */
  readonly tool_input?: string;
  /** Tool output text. */
  readonly tool_output?: string;
}

/**
 * Aggregated tool-usage statistics — used in the context XML.
 */
export interface ToolCallStat {
  /** Tool name as reported by the agent. */
  readonly tool_name: string;
  /** Total number of invocations across all ingested sessions. */
  readonly count: number;
  /** Timestamp of the most recent invocation (Unix ms). */
  readonly last_used: number;
  /** Example tool_input from the first recorded call (for context). */
  readonly sample_input?: string;
}
