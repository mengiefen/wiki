/**
 * TypeScript types mirroring the Rust `cdd-voice` JSON output contract.
 *
 * When `cdd-voice --output json` is invoked it writes a single JSON object to
 * stdout conforming to {@link VoiceOutput}.
 */

export interface VoiceSegment {
  text: string;
  start_ms: number;
  end_ms: number;
  speaker?: string;
  confidence?: number;
}

export interface VoiceOutput {
  transcript: string;
  speaker?: string;
  confidence?: number;
  duration_ms: number;
  segments: VoiceSegment[];
}

export interface VoiceClientOptions {
  /** Path to the `cdd-voice` binary (default: searches PATH). */
  binaryPath?: string;
  /** Whisper model (default: "tiny.en"). */
  model?: "tiny.en" | "base.en" | "small.en";
  /** Max recording seconds (default: 30). */
  maxSecs?: number;
  /** Silence duration before stopping in ms (default: 1500). */
  silenceMs?: number;
  /** WAV file path to transcribe instead of live mic. */
  transcribeFile?: string;
}

export interface EnrollOptions {
  /** Path to the `cdd-voice` binary. */
  binaryPath?: string;
}
