# TypeScript Voice Input Module — Implementation Plan
## Target: `.llm-wiki/` (Node.js ESM, TypeScript, offline-only)

> **Status**: Research complete — awaiting implementation approval  
> **Constraint**: 100% local, no cloud APIs, no HuggingFace auth token required

---

## 1. Research Summary

### Local code found in `~/uV/personal`

| Project | Stack | Notes |
|---|---|---|
| `me-wisper/` | React Native + `whisper.rn` | Mobile-only; uses GGUF ggml models |
| `me-wisper-desktop/` | Electron + Web APIs (`MediaRecorder`, `AudioContext`) | Browser/renderer context; whisper via Electron IPC |
| `collections/openwhispr/` | Electron; `useWhisper` checks `whisper.cpp` binary via `electronAPI` | CLI binary path detection |
| `collections/ai/voice-type/mobile/` | React Native; pure-signal `SpeakerDiarizationService` (pitch+energy+MFCC cosine) | No ML model for diarization; serviceable fallback |
| `openclaw/extensions/qqbot/src/stt.ts` | OpenAI-compatible Whisper HTTP API | Cloud-only; not relevant |

**Conclusion**: No Node.js-native fully-offline TypeScript voice implementation exists. Need to build from scratch using `sherpa-onnx` Node.js addon.

### Online library research (context7)

| Package | Purpose | Node.js? | Offline? | macOS ARM? | Diarization? |
|---|---|---|---|---|---|
| `sherpa-onnx` | ASR + VAD + diarization via ONNX | ✅ `nodejs-addon-examples/` | ✅ pre-built ONNX models | ✅ | ✅ pyannote segmentation |
| `naudiodon2` | PortAudio microphone capture | ✅ | ✅ | ✅ | — |
| `whisper.rn` | whisper.cpp bindings | ❌ React Native only | ✅ | — | — |
| `nodejs-whisper` | whisper.cpp via child_process | ✅ | ✅ (local binary) | ✅ | ❌ no diarization |
| `@ricky0123/vad-node` | Silero VAD for Node | ✅ | ✅ | ✅ | — |

**Winner: `sherpa-onnx` npm package** — single dependency covers ASR (Whisper ONNX), Silero VAD, speaker diarization (pyannote), and speaker embedding extraction. Has first-party Node.js addon examples.

---

## 2. Chosen Library Stack

```
npm install sherpa-onnx naudiodon2
npm install --save-dev @types/node
```

### Why sherpa-onnx over whisper.cpp node bindings

- One package handles VAD + ASR + diarization + speaker embedding
- Pre-built ONNX models from GitHub releases (no compilation needed)
- No HuggingFace token required for pyannote-3.0 ONNX model (pre-exported)
- Has explicit `nodejs-addon-examples/test_offline_speaker_diarization.js` and `test_vad_asr_non_streaming_whisper_microphone.js`
- Apple Silicon macOS arm64 pre-built binaries available via npm postinstall

### Model files needed (downloaded on first use)

| File | Size | Source |
|---|---|---|
| `silero_vad.onnx` | ~2 MB | sherpa-onnx GitHub releases |
| `sherpa-onnx-whisper-tiny.en/` | ~150 MB | sherpa-onnx GitHub releases |
| `sherpa-onnx-pyannote-segmentation-3-0/model.onnx` | ~17 MB | sherpa-onnx speaker-segmentation-models release |
| `3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx` | ~25 MB | sherpa-onnx speaker-recongition-models release |

All stored in `~/.local/share/cdd-desk/voice-models/` (XDG convention).

---

## 3. Architecture within `.llm-wiki/src/`

Voice is **input infrastructure**, not an LLM provider. It does NOT implement `WikiLLMProvider`. Instead it is a standalone capture-and-transcribe pipeline that feeds text into the existing wiki query flow.

```
.llm-wiki/src/
├── lib/
│   └── voice/
│       ├── voice-types.ts          # Pure interfaces and data types (no deps)
│       ├── model-manager.ts        # Download + verify model files on first use
│       ├── audio-capture.ts        # naudiodon2 → PCM Float32Array chunks + ring buffer
│       ├── vad-detector.ts         # sherpa-onnx Silero VAD — silence gating
│       ├── local-stt.ts            # sherpa-onnx OfflineRecognizer (Whisper ONNX)
│       ├── speaker-diarizer.ts     # sherpa-onnx OfflineSpeakerDiarization pipeline
│       ├── speaker-store.ts        # Read/write ~/.config/cdd-desk/speakers/ profiles
│       └── voice-pipeline.ts       # Orchestrator: capture → VAD → buffer → STT → diarize
└── scripts/
    └── voice.ts                    # CLI entry: `npm run wiki voice`
```

No changes to `provider-factory.ts`, `llm-provider.ts`, or existing providers.

---

## 4. Data Types (`voice-types.ts`)

```typescript
export interface VoiceInputResult {
  transcript: string;              // Full concatenated text
  speaker?: string;                // Best-guess enrolled name or "speaker_00"
  confidence: number;              // 0–1
  segments: VoiceSegment[];        // Per-segment breakdown
  durationMs: number;
}

export interface VoiceSegment {
  text: string;
  startMs: number;
  endMs: number;
  speaker?: string;
  confidence: number;
}

export interface SpeakerProfile {
  id: string;                      // UUID
  name: string;                    // Human-readable label
  embeddings: number[][];          // Array of 192-dim Float32Arrays (one per enrollment recording)
  enrolledAt: string;              // ISO timestamp
  sampleCount: number;
}

export interface VoiceConfig {
  modelsDir: string;               // Default: ~/.local/share/cdd-desk/voice-models
  speakersDir: string;             // Default: ~/.config/cdd-desk/speakers
  sampleRate: 16000;
  whisperModel: "tiny.en" | "base.en" | "small.en";
  numSpeakers: number | -1;        // -1 = auto-detect
  diarizationThreshold: number;    // Default 0.5
  vadSilenceMs: number;            // Default 1500ms
}
```

---

## 5. Module-by-Module Plan

### 5.1 `model-manager.ts`

- Check whether each model file exists + has expected min size
- If missing: stream-download from sherpa-onnx GitHub release URL with progress bar (using `ora`)
- Expose `async ensureModels(config: VoiceConfig): Promise<void>`
- All URLs hardcoded as constants — no runtime URL construction

### 5.2 `audio-capture.ts`

```
AudioCapture class
  - open(deviceIndex?: number): void         // naudiodon2 AudioIO open
  - startStream(onChunk: (f32: Float32Array) => void): void
  - stop(): void
  - listDevices(): AudioDevice[]
```

Uses `naudiodon2` `AudioIO` with `SampleFormat32Bit`, `sampleRate: 16000`, `channelCount: 1`.  
Emits 512-sample Float32 chunks.

### 5.3 `vad-detector.ts`

```
VadDetector class
  - load(modelPath: string): void           // sherpa-onnx.Vad(config)
  - isSpeech(f32: Float32Array): boolean
  - gate(stream: AsyncIterable<Float32Array>): AsyncIterable<Float32Array>
  // Yields only frames where VAD detects speech; adds 200ms pre/post-roll
```

Based on `sherpa-onnx.VoiceActivityDetector` with `sileroVad.model = modelPath`.

### 5.4 `local-stt.ts`

```
LocalSTT class
  - load(modelDir: string): void            // sherpa-onnx.OfflineRecognizer(config)
  - transcribe(audioFloat32: Float32Array): Promise<TranscriptResult>
  // Returns { text, tokens, timestamps }
```

Config: `model.whisper.encoder`, `model.whisper.decoder`, `model.whisper.language = "en"`, `model.whisper.task = "transcribe"`.

### 5.5 `speaker-diarizer.ts`

```
SpeakerDiarizer class
  - load(segModel: string, embModel: string, numSpeakers: number): void
  - diarize(audioFloat32: Float32Array): Promise<DiarizedSegment[]>
  // sherpa-onnx.OfflineSpeakerDiarization.process(audio)
  // Returns sorted [ { start, end, speakerId } ]
```

### 5.6 `speaker-store.ts`

```
SpeakerStore class
  - load(speakersDir: string): void
  - getAll(): SpeakerProfile[]
  - enroll(name: string, embedding: number[]): SpeakerProfile
  - identify(embedding: number[]): { profile: SpeakerProfile; score: number } | null
  - save(): void
```

Storage: one JSON file per speaker at `~/.config/cdd-desk/speakers/<id>.json`.  
Identification: cosine similarity between candidate embedding and stored enrollment mean; threshold 0.5.  
Uses `sherpa-onnx.SpeakerEmbeddingExtractor` for enrollment recording → embedding.

### 5.7 `voice-pipeline.ts` (Orchestrator)

```typescript
export async function captureAndTranscribe(config: VoiceConfig): Promise<VoiceInputResult> {
  // 1. ensureModels(config)
  // 2. Open microphone → stream Float32 frames
  // 3. Gate frames through VAD
  // 4. Accumulate speech buffer until silence_ms exceeded
  // 5. Run OfflineSpeakerDiarization on accumulated buffer → segments with speaker IDs
  // 6. For each segment: run LocalSTT.transcribe(segment_audio) → text
  // 7. For each segment: run SpeakerEmbeddingExtractor → identify against SpeakerStore
  // 8. Assemble VoiceInputResult
}
```

This is a single-utterance capture (push-to-talk or auto-stop on silence). For continuous/streaming: separate `streamTranscribe()` that yields `VoiceSegment` as it processes.

### 5.8 `scripts/voice.ts` (CLI entry)

Subcommand: `npm run wiki voice [options]`

```
Options:
  --enroll <name>     Record a 10s enrollment sample for speaker <name>
  --speakers          List enrolled speakers
  --model <name>      Whisper model: tiny.en (default), base.en, small.en
  --speakers-count    Expected number of speakers (default: auto)
  --output <format>   Output format: text (default), json
```

When invoked without `--enroll`: captures voice until silence, transcribes + diarizes, prints result as `[Speaker]: text` lines.

Integration with existing `wiki` CLI: add a `voice` subcommand to `src/cli/main.ts` (new `program.command('voice')`).

---

## 6. npm package changes (`package.json`)

```json
{
  "dependencies": {
    "sherpa-onnx": "^1.10.x",
    "naudiodon2": "^2.x"
  }
}
```

Both are optional at runtime — if absent, voice commands fail gracefully with install instructions.  
Wrap imports in dynamic `await import(...)` with try/catch so the rest of .llm-wiki loads without voice packages.

---

## 7. Speaker Enrollment Flow

```
wiki voice --enroll Alice
> Recording 10 seconds... (speak now)
> Extracting embedding...
> Enrolled "Alice" (id: abc-123, 1 sample)

wiki voice
> Recording... (speak, then pause to stop)
> [Alice]: Please summarize the CDD framework requirements.
```

On subsequent enrollments for the same name: append embedding to existing profile's `embeddings[]` array, improving identification robustness.

---

## 8. Integration Points with Existing .llm-wiki

- **`wiki query` integration**: Voice pipeline result's `.transcript` can be piped as the query text — no changes to existing query logic needed
- **`wiki voice <text>` shorthand**: `voice-pipeline.ts` exposes `transcribeFile(path)` for testing against WAV files without microphone
- **Config**: `VoiceConfig` defaults are resolved inside `voice-pipeline.ts` using Node.js `os.homedir()` — no changes to existing `config.ts`
- **TypeScript**: All modules use ESM exports matching the project's `"type": "module"` + `NodeNext` module resolution

---

## 9. File Creation Checklist (implementation phase)

| File | Lines (est.) | Dependencies |
|---|---|---|
| `src/lib/voice/voice-types.ts` | ~60 | none |
| `src/lib/voice/model-manager.ts` | ~100 | node:fs, node:path, node:https, ora |
| `src/lib/voice/audio-capture.ts` | ~80 | naudiodon2 |
| `src/lib/voice/vad-detector.ts` | ~60 | sherpa-onnx |
| `src/lib/voice/local-stt.ts` | ~80 | sherpa-onnx |
| `src/lib/voice/speaker-diarizer.ts` | ~70 | sherpa-onnx |
| `src/lib/voice/speaker-store.ts` | ~100 | node:fs, node:path, node:crypto |
| `src/lib/voice/voice-pipeline.ts` | ~120 | all voice/* modules |
| `src/scripts/voice.ts` | ~120 | voice-pipeline, commander, chalk, ora |
| `src/cli/main.ts` (edit only) | +10 lines | add `voice` subcommand |

---

## 10. Open Questions (to resolve before implementation)

1. **`sherpa-onnx` ESM compatibility**: The npm addon uses CommonJS. Will need dynamic `createRequire` or a thin CJS wrapper since .llm-wiki is `"type": "module"`. Pattern already used in `llama-cpp-provider.ts` with `createRequire`.
2. **`naudiodon2` ARM64**: Verify pre-built binaries exist for macOS Apple Silicon (M-series). If not: add `node-gyp` build step or use `node-record-lpcm16` + SoX as fallback.
3. **pyannote ONNX no-token**: The pre-exported `sherpa-onnx-pyannote-segmentation-3-0` model on GitHub releases does NOT require a HuggingFace token (it's already compiled to ONNX).
4. **Speaker count auto-detection**: When `numSpeakers = -1`, sherpa-onnx uses `threshold`-based clustering. Need to tune `diarizationThreshold` for short utterances (wiki queries are typically 5–30 seconds).
5. **Whisper model language**: Default to `tiny.en` for speed. For Dutch/multilingual CDD content: use `tiny` (multilingual) or `small` model.

---

## 11. Non-goals (explicit scope limits)

- No streaming/partial-transcript display during capture (Phase 2)
- No WebRTC or browser-based capture (that's `me-wisper-desktop` territory)
- No TTS / text-to-speech output
- No changes to existing LLM providers or wiki pipeline
- No Electron or browser dependencies
