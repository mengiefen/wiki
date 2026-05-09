# Voice Module — Rust + Tauri Implementation Plan
**Location**: `.llm-wiki/voice/`  
**Status**: Plan — awaiting implementation approval  
**Date**: 2026-05-08

---

## Overview

A self-contained Rust workspace in `.llm-wiki/voice/` that provides a **local HTTP server** exposing voice capture, transcription, and speaker diarization. The `.llm-wiki` TypeScript CLI calls this server to transcribe voice input without Rust ever being imported into the Node.js runtime.

```
┌─────────────────────────────────┐
│  wiki CLI (TypeScript/Node.js)  │
│  npm run wiki voice             │
└──────────┬──────────────────────┘
           │ HTTP  localhost:47821
           ▼
┌─────────────────────────────────┐
│  voice server (Rust / Axum)     │
│  POST /capture                  │
│  POST /transcribe               │
│  GET  /speakers                 │
│  POST /speakers/enroll          │
│  GET  /health                   │
└─────────────────────────────────┘
```

**Why a local HTTP server instead of Tauri app?** The `.llm-wiki` tool is a CLI — not a desktop app. Tauri is used only as an **optional system-tray widget** / GUI for enrollment and live visualization. The core functionality is the Axum server binary which the TypeScript CLI can `spawn` as a subprocess and talk to over HTTP.

---

## Architecture Decision: Tauri vs. pure Axum

| Use case | Approach |
|---|---|
| `wiki voice` CLI transcription | Rust Axum server (`cdd-voice-server`) spawned by TS |
| Voice enrollment GUI | Tauri app (`cdd-voice-tray`) wraps the same Axum server |
| Speaker profile management | Both talk to the same Axum HTTP API |

Two Rust binaries from one workspace:
- `cdd-voice-server` — headless Axum HTTP server (always built)
- `cdd-voice-tray` — Tauri system-tray app that embeds the server (optional GUI)

---

## Technology Stack (all verified via context7)

| Layer | Crate | Version | Notes |
|---|---|---|---|
| HTTP server | `axum` | `0.8.x` | Tokio-native, ergonomic JSON routing |
| Async runtime | `tokio` | `1.x` | features: `full` |
| Audio capture | `cpal` | `0.17.x` | Cross-platform; CoreAudio on macOS ARM |
| STT | `whisper-rs` | `0.14.x` | whisper.cpp bindings; Metal GPU on macOS |
| Speaker diarization | `sherpa-onnx` | `1.10.x` | ONNX: pyannote seg + 3dspeaker embedding |
| Serialization | `serde` + `serde_json` | `1.x` | JSON request/response |
| Error handling | `anyhow` | `1.x` | Ergonomic `?` propagation |
| Logging | `tracing` + `tracing-subscriber` | latest | Structured JSON logs |
| Desktop GUI | `tauri` | `2.x` | System tray, optional |
| Config | `dirs` | `6.x` | XDG paths for model storage |
| HTTP client (TS side) | built-in `fetch` | — | TypeScript calls the server |

---

## Folder Structure

```
.llm-wiki/voice/
├── Cargo.toml                   # Workspace root
├── Cargo.lock
├── README.md
├── Makefile                     # Build shortcuts: make build, make dev, make install
│
├── crates/
│   ├── voice-core/              # Library: all business logic
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── lib.rs
│   │       ├── audio_capture.rs     # cpal mic → PCM f32 chunks
│   │       ├── vad.rs               # whisper-rs built-in VAD gating
│   │       ├── transcribe.rs        # whisper-rs full pipeline
│   │       ├── diarize.rs           # sherpa-onnx OfflineSpeakerDiarization
│   │       ├── speaker_store.rs     # JSON profiles in ~/.config/cdd-desk/speakers/
│   │       ├── model_manager.rs     # Download / verify model files
│   │       └── types.rs             # Shared data types and API DTOs
│   │
│   ├── voice-server/            # Binary: Axum HTTP server
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── main.rs              # tokio::main, spawn Axum
│   │       ├── routes/
│   │       │   ├── mod.rs
│   │       │   ├── health.rs        # GET /health
│   │       │   ├── capture.rs       # POST /capture  (mic → transcript)
│   │       │   ├── transcribe.rs    # POST /transcribe (WAV file → transcript)
│   │       │   └── speakers.rs      # GET/POST /speakers[/enroll]
│   │       └── state.rs             # AppState: Arc<Mutex<VoiceEngine>>
│   │
│   └── voice-tray/              # Binary: Tauri system-tray app (optional)
│       ├── Cargo.toml
│       ├── tauri.conf.json
│       └── src/
│           ├── main.rs              # tauri::Builder, embed voice-server
│           └── commands.rs          # #[tauri::command] wrappers over voice-core
│
├── ui/                          # Tauri frontend (Vite + React, minimal)
│   ├── package.json
│   ├── vite.config.ts
│   └── src/
│       ├── App.tsx
│       ├── EnrollmentView.tsx
│       └── SpeakerList.tsx
│
└── models/                      # .gitignore'd; populated by model_manager on first run
    └── .gitkeep
```

---

## API Contracts

### `GET /health`
```json
{ "status": "ok", "version": "0.1.0" }
```

### `POST /capture`
Starts microphone capture, records until silence, returns transcript.
```json
// Request
{
  "max_duration_secs": 30,
  "silence_threshold_ms": 1500,
  "language": "en",
  "num_speakers": -1
}

// Response
{
  "transcript": "Please summarize the WWFT requirements.",
  "speaker": "Alice",
  "confidence": 0.91,
  "duration_ms": 4200,
  "segments": [
    { "text": "Please summarize", "start_ms": 0, "end_ms": 1800, "speaker": "Alice", "confidence": 0.93 },
    { "text": "the WWFT requirements.", "start_ms": 1900, "end_ms": 4200, "speaker": "Alice", "confidence": 0.89 }
  ]
}
```

### `POST /transcribe`
Transcribe a WAV file (for testing).
```json
// Request
{ "wav_path": "/tmp/recording.wav", "language": "en", "num_speakers": -1 }

// Response — same shape as /capture
```

### `GET /speakers`
```json
{ "speakers": [{ "id": "abc-123", "name": "Alice", "sample_count": 3, "enrolled_at": "2026-05-08T10:00:00Z" }] }
```

### `POST /speakers/enroll`
```json
// Request
{ "name": "Alice", "wav_path": "/tmp/enrollment.wav" }
// Response
{ "id": "abc-123", "name": "Alice", "sample_count": 1 }
```

---

## Crate Details

### `voice-core`

#### `types.rs`
```rust
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct VoiceSegment {
    pub text: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub speaker: Option<String>,
    pub confidence: f32,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct TranscriptResult {
    pub transcript: String,
    pub speaker: Option<String>,
    pub confidence: f32,
    pub duration_ms: u64,
    pub segments: Vec<VoiceSegment>,
}
```

#### `audio_capture.rs`
- `cpal`: `Host::default()` → `default_input_device()` → `build_input_stream` with f32 callback
- Emit 512-sample chunks via `tokio::sync::mpsc::channel`
- `CaptureSession::record_until_silence(threshold_ms) -> Vec<f32>`

#### `vad.rs`
- Use `whisper-rs` `WhisperVadContext` (built-in Silero VAD in whisper.cpp)
- Or: gate from `cpal` stream using energy threshold as fallback
- `VadGate::is_speech(chunk: &[f32]) -> bool`

#### `transcribe.rs`
```rust
// WhisperContext::new_with_params(model_path, params)
// WhisperState::full(params, &pcm_data)
// iter segments → WhisperSegment::to_str()
```
- Model path: `~/.local/share/cdd-desk/voice-models/ggml-base.en.bin`
- `WhisperContextParameters::use_gpu(true)` for Metal on macOS
- `WhisperContextParameters::flash_attn(true)` for speed

#### `diarize.rs`
- `sherpa_onnx::OfflineSpeakerDiarization` with pyannote segmentation + 3dspeaker embedding
- `SpeakerDiarizer::diarize(pcm: &[f32]) -> Vec<DiarizedSegment>`
- Map `speaker_NN` IDs to enrolled names via `speaker_store`

#### `speaker_store.rs`
- JSON file per speaker at `~/.config/cdd-desk/speakers/{id}.json`
- `SpeakerStore::identify(embedding: &[f32]) -> Option<(String, f32)>` — cosine similarity

#### `model_manager.rs`
- Check `~/.local/share/cdd-desk/voice-models/` for each model
- Stream download with progress if missing (using `reqwest`)
- Models:
  - `ggml-base.en.bin` (Whisper base English, ~142MB) — from Hugging Face ggerganov/whisper.cpp
  - `silero_vad.onnx` (~2MB) — from sherpa-onnx releases
  - `sherpa-onnx-pyannote-segmentation-3-0/model.onnx` (~17MB)
  - `3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx` (~25MB)

### `voice-server`

#### `state.rs`
```rust
pub struct AppState {
    pub engine: Arc<tokio::sync::Mutex<VoiceEngine>>,
    pub config: VoiceConfig,
}
```

#### `main.rs`
```rust
#[tokio::main]
async fn main() {
    let state = Arc::new(AppState::new().await?);
    let app = Router::new()
        .route("/health", get(health::handler))
        .route("/capture", post(capture::handler))
        .route("/transcribe", post(transcribe::handler))
        .route("/speakers", get(speakers::list))
        .route("/speakers/enroll", post(speakers::enroll))
        .with_state(state);

    let listener = TcpListener::bind("127.0.0.1:47821").await?;
    axum::serve(listener, app).await?;
}
```

Port `47821` — chosen to avoid conflicts. Configurable via env `CDD_VOICE_PORT`.

### `voice-tray` (Tauri)

#### `main.rs`
```rust
fn main() {
    tauri::Builder::default()
        .manage(VoiceServerHandle::start_embedded())
        .invoke_handler(tauri::generate_handler![
            commands::get_speakers,
            commands::enroll_speaker,
            commands::capture_voice,
        ])
        .setup(|app| {
            // Build system tray with Start/Stop + Open options
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

The Tauri app **spawns the voice-server** binary and kills it on quit, or can embed the Axum router directly in the Tauri process.

---

## TypeScript Integration (`.llm-wiki/src/`)

Add `src/lib/voice-client.ts`:

```typescript
// Thin HTTP client — calls the Rust voice server
export class VoiceClient {
  constructor(private port = 47821) {}

  async capture(opts?: { maxSecs?: number; language?: string }): Promise<TranscriptResult> {
    const res = await fetch(`http://127.0.0.1:${this.port}/capture`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ max_duration_secs: opts?.maxSecs ?? 30, language: opts?.language ?? "en", num_speakers: -1 }),
    });
    return res.json();
  }

  async health(): Promise<boolean> {
    try {
      const res = await fetch(`http://127.0.0.1:${this.port}/health`);
      return res.ok;
    } catch { return false; }
  }
}
```

Add `src/scripts/voice.ts` — the `wiki voice` CLI entry:
1. Try `await client.health()`
2. If server not running → `spawn('path/to/cdd-voice-server')` and wait for health
3. Call `client.capture()` → print `[Speaker]: text`

---

## `Cargo.toml` (workspace root)

```toml
[workspace]
members = [
    "crates/voice-core",
    "crates/voice-server",
    "crates/voice-tray",
]
resolver = "2"

[workspace.dependencies]
tokio       = { version = "1", features = ["full"] }
axum        = "0.8"
serde       = { version = "1", features = ["derive"] }
serde_json  = "1"
anyhow      = "1"
tracing     = "1"
dirs        = "6"
reqwest     = { version = "0.12", features = ["stream"] }
whisper-rs  = { version = "0.14", features = ["metal"] }
sherpa-onnx = "1.10"
cpal        = "0.17"
```

---

## `voice-core/Cargo.toml`

```toml
[package]
name = "voice-core"
version = "0.1.0"
edition = "2021"

[dependencies]
tokio       = { workspace = true }
serde       = { workspace = true }
serde_json  = { workspace = true }
anyhow      = { workspace = true }
tracing     = { workspace = true }
dirs        = { workspace = true }
reqwest     = { workspace = true }
whisper-rs  = { workspace = true }
sherpa-onnx = { workspace = true }
cpal        = { workspace = true }
uuid        = { version = "1", features = ["v4"] }
chrono      = { version = "0.4", features = ["serde"] }

[build-dependencies]
# whisper-rs links to whisper.cpp; cmake needed on macOS for Metal build
```

---

## `voice-server/Cargo.toml`

```toml
[package]
name = "voice-server"
version = "0.1.0"
edition = "2021"

[[bin]]
name = "cdd-voice-server"
path = "src/main.rs"

[dependencies]
voice-core  = { path = "../voice-core" }
axum        = { workspace = true }
tokio       = { workspace = true }
serde       = { workspace = true }
serde_json  = { workspace = true }
anyhow      = { workspace = true }
tracing     = { workspace = true }
tracing-subscriber = { version = "0.3", features = ["json"] }
```

---

## `voice-tray/Cargo.toml`

```toml
[package]
name = "voice-tray"
version = "0.1.0"
edition = "2021"

[[bin]]
name = "cdd-voice-tray"
path = "src/main.rs"

[dependencies]
voice-core  = { path = "../voice-core" }
tauri       = { version = "2", features = ["system-tray"] }
tokio       = { workspace = true }
serde       = { workspace = true }
serde_json  = { workspace = true }
anyhow      = { workspace = true }
```

---

## Build & Install

```makefile
# .llm-wiki/voice/Makefile

.PHONY: build install dev clean

build:
	cargo build --release -p voice-server

build-tray:
	cargo build --release -p voice-tray

install: build
	cp target/release/cdd-voice-server ~/.local/bin/

dev:
	cargo run -p voice-server -- --port 47821

test:
	cargo test --workspace

clean:
	cargo clean
```

---

## Implementation Phases

### Phase 1 — Headless server (core value, ~2 days)
1. Scaffold workspace Cargo files
2. `voice-core`: `types.rs`, `model_manager.rs`, `audio_capture.rs`
3. `voice-core`: `vad.rs`, `transcribe.rs` (whisper-rs, no diarization yet)
4. `voice-server`: `main.rs` + `/health` + `/transcribe` routes
5. TypeScript `voice-client.ts` + `scripts/voice.ts`
6. End-to-end test: `npm run wiki voice` → whispers into mic → prints text

### Phase 2 — Speaker diarization (~1 day)
7. `voice-core`: `diarize.rs` (sherpa-onnx)
8. `voice-core`: `speaker_store.rs`
9. `/capture` route with diarization
10. `/speakers` and `/speakers/enroll` routes

### Phase 3 — Tauri GUI (optional, ~1 day)
11. `voice-tray`: scaffold Tauri commands
12. `ui/`: Enrollment form + speaker list
13. System tray integration

---

## Open Questions

1. **`whisper-rs` Metal feature**: Requires `cmake` + Xcode CLT. Document as prerequisite. Build script should check `which cmake`.
2. **`sherpa-onnx` Cargo crate**: The Rust crate `sherpa-onnx` on crates.io links against pre-built ONNX Runtime. Verify `arm64-apple-darwin` binary availability before Phase 2.
3. **`cpal` CoreAudio permissions**: macOS requires `NSMicrophoneUsageDescription` in Info.plist. For headless server binary this must be in `voice-server`'s Info.plist or handled via TCC prompt.
4. **Port conflicts**: `47821` hardcoded default; configurable via `CDD_VOICE_PORT` env var.
5. **Model download size**: ~185MB total on first run. Add `--skip-download` flag for air-gapped use with manually placed models.

---

## Non-Goals

- No streaming partial transcription to TS (Phase 2 concern)
- No Windows support initially (macOS arm64 primary target)
- No wake-word detection
- No audio playback / TTS
- No changes to existing `.llm-wiki` TypeScript providers
