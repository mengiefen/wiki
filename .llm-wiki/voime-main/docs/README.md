# cdd-voice — Technical Documentation

> Fully offline voice capture, VAD, transcription, and speaker diarization.  
> Implemented as a Rust binary (`cdd-voice`) that the `.llm-wiki` TypeScript CLI
> spawns as a subprocess.

---

## Table of contents

1. [Architecture overview](#architecture-overview)
2. [Technology stack](#technology-stack)
3. [Module guide](#module-guide)
4. [Building](#building)
5. [CLI usage](#cli-usage)
6. [TypeScript integration](#typescript-integration)
7. [Model setup](#model-setup)
8. [Testing](#testing)
9. [Extending](#extending)

---

## Architecture overview

```
┌────────────────────────────────────────────────────────┐
│   wiki CLI  (TypeScript · Commander.js)                │
│   wiki voice [options]                                 │
└──────────────────────┬─────────────────────────────────┘
                       │  child_process.spawn
                       │  stdout JSON  /  stderr diag
                       ▼
┌────────────────────────────────────────────────────────┐
│   cdd-voice  (Rust binary)                             │
│                                                        │
│  ┌──────────┐  ┌──────────┐  ┌──────────────────────┐ │
│  │ audio    │→ │  VAD     │→ │  Transcriber         │ │
│  │ capture  │  │ (sherpa) │  │  (whisper-rs / Metal)│ │
│  └──────────┘  └──────────┘  └──────────────────────┘ │
│                                      │                 │
│                              ┌───────▼──────┐          │
│                              │ SpeakerStore │          │
│                              │ (~/.config/) │          │
│                              └──────────────┘          │
│                                      │                 │
│                              ┌───────▼──────┐          │
│                              │  JSON stdout │          │
│                              └──────────────┘          │
└────────────────────────────────────────────────────────┘
```

**Design decisions:**

| Decision | Rationale |
|---|---|
| Subprocess, not HTTP server | No background daemon needed; simpler lifecycle for a CLI tool |
| Offline-only (no cloud STT) | Legal data must not leave the machine |
| `cfg(not(test))` hardware gates | All hardware-dependent code excluded from test builds; tests run without mic or model files |
| Trait-based ports (`Transcriber`, `VadProcessor`, `AudioSource`) | Each layer is mockable; TDD discipline enforced throughout |

---

## Technology stack

| Layer | Crate | Version | Notes |
|---|---|---|---|
| Audio capture | `cpal` | `0.17` | CoreAudio on macOS ARM; WASAPI on Windows |
| STT | `whisper-rs` | `0.16` | whisper.cpp via Metal GPU on macOS |
| VAD | `sherpa-onnx` | `1.13` | Silero VAD ONNX model |
| CLI | `clap` | `4` | Derive macro |
| Serialization | `serde` + `serde_json` | `1` | All I/O types `#[derive(Serialize, Deserialize)]` |
| Async + model download | `tokio` + `reqwest` | `1` / `0.13` | `stream` feature only |
| Download progress | `indicatif` | `0.18` | Progress bars to stderr |
| Error handling | `anyhow` | `1` | `?` propagation throughout |
| UUID / timestamps | `uuid` + `chrono` | `1` / `0.4` | Speaker profile IDs and enrollment timestamps |
| Ring buffer | `ringbuf` | `0.5` | Future audio-capture optimisation |

---

## Module guide

### `src/types.rs`
Core value types. All are `#[derive(Serialize, Deserialize)]` frozen dataclasses.

| Type | Purpose |
|---|---|
| `VoiceSegment` | One transcribed segment with time offsets and optional speaker |
| `VoiceInputResult` | Top-level result written to stdout as JSON |
| `SpeakerProfile` | Persisted speaker enrollment record |
| `VoiceConfig` | Runtime config (model paths, thresholds, dirs) |
| `WhisperModel` | `TinyEn` / `BaseEn` / `SmallEn` — drives download URL + min bytes |
| `OutputFormat` | `Text` / `Json` |

### `src/model_manager.rs`
Checks and downloads model files.

```
ModelManager::new(config)
  ├── model_status()        → Missing | Corrupt | Present
  ├── vad_model_status()    → Missing | Present
  ├── models_ready()        → bool
  └── ensure_models()       → downloads missing files with progress bars
```

Model files are stored in `~/.local/share/cdd-desk/voice-models/`.  
Download is gated with `#[cfg(not(test))]` — tests never hit the network.

### `src/speaker_store.rs`
Flat-file speaker profile store. Each profile is a JSON file at
`~/.config/cdd-desk/speakers/<uuid>.json`.

```
SpeakerStore::new(dir)
  ├── list()                → Vec<SpeakerProfile>
  ├── enroll(name, embeddings) → Result<String>   (returns UUID)
  ├── add_embedding(id, emb)
  ├── remove(id)
  ├── find_by_name(name)    → Option<SpeakerProfile>
  └── identify(query, threshold) → Result<Option<String>>  (cosine similarity)
```

### `src/diarize.rs`
Lightweight speaker feature extraction (no neural network, no model file).

- `extract_features(samples) -> FeatureVector` — 8-dim: RMS, ZCR, spectral centroid, low-band ratio, 4 reserved
- `assign_speaker(query, store, threshold)` — delegates to `store.identify()`

### `src/transcribe.rs`
Port + implementation for speech-to-text.

```rust
pub trait Transcriber: Send + Sync {
    fn transcribe(&self, req: &TranscribeRequest) -> Result<TranscribeResponse>;
}
```

`WhisperTranscriber` (compiled only outside tests) loads the `.bin` model and
calls the whisper-rs state machine.  
Tests use a `MockTranscriber` that returns a fixed `TranscribeResponse`.

### `src/vad.rs`
Two-tier voice activity detection.

| Type | Role |
|---|---|
| `SilenceGate` | Pure sample-counting gate — no model needed, used in all builds |
| `SherpaVad` (cfg(not(test))) | Silero VAD ONNX model via sherpa-onnx |
| `VadProcessor` trait | Shared interface; mock in tests returns scripted `VadEvent`s |

```
VadEvent::SpeechStart | Speech | SpeechEnd | Silence
```

### `src/audio_capture.rs`
Port + implementation for microphone audio.

```rust
pub trait AudioSource: Send {
    fn next_window(&mut self) -> Result<Vec<f32>, CaptureError>;
    fn sample_rate(&self) -> u32;
    fn channels(&self) -> u16;
}
```

`CpalAudioSource` (cfg(not(test))) opens the default input device and returns
512-sample (32 ms at 16 kHz) mono f32 windows.

### `src/pipeline.rs`
Connects the three ports into a single blocking call.

```
Pipeline::new(config, source, vad, transcriber)
  └── run(sample_rate) -> Result<PipelineOutput>
```

Algorithm:
1. Pull windows from `AudioSource` until `max_secs` or `EndOfStream`
2. For each window call `VadProcessor::process_window()`
3. Accumulate `Speech` windows into a sample buffer
4. After stream ends, call `Transcriber::transcribe()` on the buffer
5. Return `PipelineOutput { transcript, speaker, segments, duration_ms }`

### `src/main.rs`
Clap CLI entry point. See [CLI usage](#cli-usage).

---

## Building

**Prerequisites:**  
- Rust stable toolchain (`rustup update stable`)
- On macOS: Xcode Command Line Tools (for Metal / CoreAudio)
- `cmake` for whisper-rs native build (install via `brew install cmake`)

```bash
cd .llm-wiki/voice

# Debug build
cargo build

# Release build (recommended for production use)
cargo build --release

# The binary ends up at:
#   target/debug/cdd-voice    (debug)
#   target/release/cdd-voice  (release)
```

To install globally:

```bash
cargo install --path .
```

The binary is then available as `cdd-voice` on PATH, which the TypeScript
client picks up automatically.

---

## CLI usage

```
cdd-voice [OPTIONS]
```

### Options

| Flag | Default | Description |
|---|---|---|
| `--model <name>` | `tiny.en` | Whisper model variant: `tiny.en`, `base.en`, `small.en` |
| `--output <fmt>` | `text` | Output format: `text` or `json` |
| `--max-secs <n>` | `30` | Maximum recording time in seconds |
| `--silence-ms <n>` | `1500` | Silence duration that triggers stop |
| `--transcribe <path>` | — | Transcribe a WAV file (f32le 16kHz mono) instead of live mic |
| `--enroll <name>` | — | Enroll a new speaker (records 10 seconds) |
| `--speakers` | — | List enrolled speaker profiles as JSON |

### Examples

```bash
# Live transcription — text output
cdd-voice

# Live transcription — JSON output
cdd-voice --output json

# Transcribe a file
cdd-voice --transcribe recording.wav --output json

# Use a larger model
cdd-voice --model base.en --output json

# Enroll a speaker
cdd-voice --enroll Alice

# List speakers
cdd-voice --speakers
```

### JSON output schema

When `--output json` is used, `cdd-voice` writes a single JSON object to stdout:

```json
{
  "transcript": "The quick brown fox jumps over the lazy dog.",
  "speaker": "Alice",
  "duration_ms": 3200,
  "segments": [
    {
      "text": "The quick brown fox",
      "start_ms": 0,
      "end_ms": 1400,
      "speaker": "Alice",
      "confidence": 0.0
    },
    {
      "text": "jumps over the lazy dog.",
      "start_ms": 1400,
      "end_ms": 3200,
      "speaker": "Alice",
      "confidence": 0.0
    }
  ]
}
```

Exit codes:
- `0` — success
- `1` — error (message on stderr)

---

## TypeScript integration

The `.llm-wiki` CLI calls `cdd-voice` through three helpers:

```typescript
import { captureVoice, listSpeakers, enrollSpeaker } from "./src/lib/voice/voice-client.js";

// Live mic transcription
const result = await captureVoice({ model: "tiny.en", maxSecs: 30 });
console.log(result.transcript);

// Transcribe a file
const result = await captureVoice({ transcribeFile: "clip.wav", output: "json" });

// Speaker management
const speakers = await listSpeakers();
await enrollSpeaker("Alice");
```

Binary resolution order:
1. `VoiceClientOptions.binaryPath` (explicit override)
2. `CDD_VOICE_BIN` environment variable
3. `<wiki-root>/voice/target/debug/cdd-voice` (repo dev build)
4. `cdd-voice` on PATH (installed release build)

### `wiki voice` CLI sub-command

```bash
# After `npm run build` in .llm-wiki/:
npx wiki voice --output json
npx wiki voice --enroll Alice
npx wiki voice --speakers
npx wiki voice --transcribe clip.wav
```

---

## Model setup

Models are downloaded automatically on first run. To pre-download:

```bash
cdd-voice --model tiny.en   # downloads ~75 MB ggml-tiny.en.bin + silero_vad.onnx
cdd-voice --model base.en   # downloads ~142 MB
cdd-voice --model small.en  # downloads ~466 MB
```

Model paths (XDG-compliant):

| File | Location |
|---|---|
| `ggml-tiny.en.bin` | `~/.local/share/cdd-desk/voice-models/ggml-tiny.en.bin` |
| `ggml-base.en.bin` | `~/.local/share/cdd-desk/voice-models/ggml-base.en.bin` |
| `ggml-small.en.bin` | `~/.local/share/cdd-desk/voice-models/ggml-small.en.bin` |
| `silero_vad.onnx` | `~/.local/share/cdd-desk/voice-models/silero_vad.onnx` |
| Speaker profiles | `~/.config/cdd-desk/speakers/<uuid>.json` |

To use a custom model path, set `CDD_VOICE_MODELS_DIR`:

```bash
export CDD_VOICE_MODELS_DIR=/Volumes/fast/models
cdd-voice --model base.en
```

---

## Testing

All tests run without hardware and without model files. Hardware-dependent code
is gated with `#[cfg(not(test))]`.

```bash
# Run all tests
cargo test

# Run a single module
cargo test --test vad_test
cargo test --test pipeline_test

# Run with output
cargo test -- --nocapture
```

### Test inventory (68 tests)

| Test file | Tests | What it covers |
|---|---|---|
| `tests/types_test.rs` | 12 | Serialization round-trips, `WhisperModel` helpers |
| `tests/model_manager_test.rs` | 9 | File-size checks, `ModelStatus`, dir creation |
| `tests/speaker_store_test.rs` | 10 | CRUD, cosine similarity, identify |
| `tests/diarize_test.rs` | 12 | Feature extraction, `assign_speaker` |
| `tests/transcribe_test.rs` | 8 | `merge_segment_text`, mock `Transcriber` |
| `tests/vad_test.rs` | 7 | `SilenceGate` state machine, mock `VadProcessor` |
| `tests/audio_capture_test.rs` | 5 | `CaptureConfig`, mock `AudioSource` |
| `tests/pipeline_test.rs` | 5 | Full pipeline with mocks end-to-end |

### Adding tests

Each test file imports only from `cdd_voice::` public API. For new hardware-
dependent types, follow the `cfg(not(test))` / trait pattern:

```rust
// In src/your_module.rs:
pub trait YourPort: Send + Sync { ... }

#[cfg(not(test))]
pub struct RealImpl { ... }

#[cfg(not(test))]
impl YourPort for RealImpl { ... }

// In tests/your_module_test.rs:
struct MockImpl { ... }
impl YourPort for MockImpl { ... }
```

---

## Extending

### Add a new Whisper model

1. Add a variant to `WhisperModel` in `src/types.rs`
2. Implement `file_name()`, `download_url()`, `expected_min_bytes()` for it
3. Add a `from_str()` mapping
4. Add a clap `ModelArg` variant in `src/main.rs`

### Add GPU / accelerator support

`whisper-rs` supports Metal (macOS), CUDA (Linux/Windows), and OpenCL. Enable
them in `Cargo.toml`:

```toml
whisper-rs = { version = "0.16", features = ["metal"] }   # macOS (default)
whisper-rs = { version = "0.16", features = ["cuda"] }    # NVIDIA
```

### Add a second VAD model (TEN-VAD)

`sherpa-onnx` ships with `TenVadModelConfig`. Set its `model` field and leave
`SileroVadModelConfig::model` as `None`.

### Pipe output to another tool

```bash
cdd-voice --output json | jq '.transcript'
cdd-voice --output json | jq '.segments[] | {start_ms, text}'
```
