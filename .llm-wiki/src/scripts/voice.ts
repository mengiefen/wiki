/**
 * scripts/voice.ts
 *
 * CLI entry point for the `wiki voice` sub-command.
 * Delegates all heavy lifting to `voice-client.ts`; this file only handles
 * argument parsing and formatting of the output.
 */

import { captureVoice, enrollSpeaker, listSpeakers } from "../lib/voice/voice-client.js";
import { type VoiceOutput } from "../lib/voice/voice-types.js";

// ---------------------------------------------------------------------------
// runVoice — called by cli/main.ts
// ---------------------------------------------------------------------------

export interface VoiceCliOptions {
  /** Enroll a new speaker by name. */
  enroll?: string;
  /** List enrolled speakers. */
  speakers?: boolean;
  /** Whisper model variant. */
  model?: "tiny.en" | "base.en" | "small.en";
  /** Maximum recording time in seconds. */
  maxSecs?: number;
  /** Silence duration before stopping (ms). */
  silenceMs?: number;
  /** Output format: "text" (default) or "json". */
  output?: "text" | "json";
  /** Path to a WAV file to transcribe instead of live mic. */
  transcribe?: string;
}

/**
 * Execute the voice command with the provided options.
 *
 * Writes to `process.stdout`. Throws on error (caller formats + prints).
 */
export async function runVoice(opts: VoiceCliOptions): Promise<void> {
  // ── List speakers ──────────────────────────────────────────────────────
  if (opts.speakers) {
    const profiles = await listSpeakers();
    process.stdout.write(JSON.stringify(profiles, null, 2) + "\n");
    return;
  }

  // ── Enroll ─────────────────────────────────────────────────────────────
  if (opts.enroll) {
    await enrollSpeaker(opts.enroll);
    process.stdout.write(`Enrolled speaker: ${opts.enroll}\n`);
    return;
  }

  // ── Transcribe / capture ───────────────────────────────────────────────
  const result: VoiceOutput = await captureVoice({
    model: opts.model,
    maxSecs: opts.maxSecs,
    silenceMs: opts.silenceMs,
    transcribeFile: opts.transcribe,
  });

  if (opts.output === "json") {
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } else {
    process.stdout.write(result.transcript + "\n");
  }
}
