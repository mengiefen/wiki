/**
 * voice-client.ts
 *
 * Spawns the `cdd-voice` Rust binary as a subprocess and parses its JSON
 * output into a typed {@link VoiceOutput}.
 *
 * The binary is resolved from:
 *   1. `options.binaryPath` (explicit override)
 *   2. `CDD_VOICE_BIN` environment variable
 *   3. `cdd-voice` on PATH
 *   4. `<wiki-root>/voice/target/debug/cdd-voice` (dev fallback)
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { type EnrollOptions, type VoiceClientOptions, type VoiceOutput } from "./voice-types.js";

// ---------------------------------------------------------------------------
// Binary resolution
// ---------------------------------------------------------------------------

function resolveBinary(override?: string): string {
  if (override) return override;
  if (process.env["CDD_VOICE_BIN"]) return process.env["CDD_VOICE_BIN"];

  // Dev fallback: repo-local debug build
  const devPath = resolve(
    new URL(import.meta.url).pathname,
    "../../../../voice/target/debug/cdd-voice",
  );
  if (existsSync(devPath)) return devPath;

  return "cdd-voice"; // rely on PATH
}

// ---------------------------------------------------------------------------
// Core helper
// ---------------------------------------------------------------------------

function runBinary(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const bin = resolveBinary();
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });

    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`cdd-voice exited ${code}: ${stderr.trim()}`));
      } else {
        resolve(stdout);
      }
    });

    child.on("error", (e) => reject(new Error(`Failed to start cdd-voice: ${e.message}`)));
  });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Run live microphone capture → VAD → transcription.
 *
 * @returns Parsed {@link VoiceOutput} from the binary.
 */
export async function captureVoice(options: VoiceClientOptions = {}): Promise<VoiceOutput> {
  const args: string[] = ["--output", "json"];

  if (options.model) args.push("--model", options.model);
  if (options.maxSecs !== undefined) args.push("--max-secs", String(options.maxSecs));
  if (options.silenceMs !== undefined) args.push("--silence-ms", String(options.silenceMs));
  if (options.transcribeFile) args.push("--transcribe", options.transcribeFile);

  const raw = await runBinary(options.binaryPath ? ["--output", "json", ...args.slice(2)] : args);
  return JSON.parse(raw) as VoiceOutput;
}

/**
 * List enrolled speaker profiles as JSON.
 */
export async function listSpeakers(options: VoiceClientOptions = {}): Promise<unknown[]> {
  const raw = await runBinary(["--speakers"]);
  return JSON.parse(raw) as unknown[];
}

/**
 * Enroll a new speaker (records 10 s of mic audio).
 */
export async function enrollSpeaker(name: string, options: EnrollOptions = {}): Promise<void> {
  await runBinary(["--enroll", name]);
}
