# cdd-voice

Offline, fully local speech recognition for macOS (Metal GPU).  
Whisper (ggml) for transcription · Silero VAD for silence detection · cosine-similarity speaker diarization.

---

## Quick start

```bash
# Build
cargo build --release --bin cdd-voice

# Run (stream mode, default)
./target/release/cdd-voice
```

---

## Modes

### `--mode stream` *(default)*

Continuous utterance loop. Listens → detects speech → transcribes → prints → repeats.  
Stop with **Ctrl+C**.

```bash
cdd-voice --mode stream --silence-ms 1500 --max-secs 30
```

| Flag | Default | Description |
|------|---------|-------------|
| `--silence-ms` | `2000` | Milliseconds of silence that ends an utterance |
| `--max-secs` | `60` | Hard cap on recording time per utterance |
| `--once` | — | Transcribe one utterance then exit |

---

### `--mode meeting`

Records the entire session (until **Ctrl+C**), then transcribes in 30-second overlapping chunks.  
Best for long recordings — conference calls, interviews, lectures.

```bash
cdd-voice --mode meeting
```

Output is printed as a single merged transcript after the session ends.

---

## Output

### Pretty (default)

Rendered with the pi-mono dark palette — utterance cards with confidence pills and speaker labels.

```bash
cdd-voice                          # pretty, stream mode
cdd-voice --mode meeting           # pretty, meeting mode
```

### JSON

Structured output suitable for piping into other tools:

```bash
cdd-voice --json
cdd-voice --mode meeting --json
```

Each utterance emits:

```json
{
  "transcript": "Hello, this is a test.",
  "speaker": "Alice",
  "segments": [
    {
      "text": " Hello, this is a test.",
      "start_ms": 0,
      "end_ms": 2400,
      "speaker": "Alice",
      "confidence": 0.91
    }
  ],
  "duration_ms": 2400
}
```

`speaker` is `null` when no speakers are enrolled (see below).

---

## Models

| Flag value | Size | Speed | Quality |
|------------|------|-------|---------|
| `tiny.en` *(default)* | 74 MB | fastest | good |
| `base.en` | 142 MB | fast | better |
| `small.en` | 466 MB | moderate | best |

```bash
cdd-voice --model base.en
```

Models are downloaded automatically on first use to `~/.local/share/cdd-desk/voice-models/`.

---

## Speaker diarization

Diarization uses **neural speaker embeddings** (NeMo SpeakerNet ONNX via `sherpa-rs`) with cosine
similarity matching — fully offline, no cloud required. Two modes:

- **Real-time** (stream/TUI): each VAD segment → embedding → identify against enrolled profiles.
- **Batch** (meeting mode / `POST /diarize`): pyannote segmentation + eres2net embeddings + clustering.

Models are downloaded automatically by `voime download-models`.  
See [`docs/DIARIZATION.md`](docs/DIARIZATION.md) for full technical details.

### Enroll a speaker

```bash
voime --enroll Alice
# Records 10 seconds → saves profile to ~/.config/cdd-desk/speakers/
```

Enroll multiple speakers separately. Each enrollment generates a UUID profile on disk.

### List enrolled speakers

```bash
voime --speakers
voime --speakers --json     # JSON array of profiles
```

### How it works at runtime

Once at least one speaker is enrolled, diarization is **automatically active** — no extra flag needed.  
Each utterance (stream mode) or 30-second chunk (meeting mode) is identified against all profiles.  
The matched speaker name appears in the output:

- Pretty: `👤 Alice` next to the utterance label
- JSON: `"speaker": "Alice"` on the top-level object and all segments

If the best cosine similarity is below the threshold (default `0.72`), speaker stays `null`.

### Auto-enroll unknown voices

```bash
voime --auto-enroll --mode stream
```

Registers each new voice as `auto_000`, `auto_001`, … automatically.
Works with an empty speaker store — no pre-enrollment required.

---

## Transcribe a file

Transcribes a raw **f32-LE PCM** file at 16 kHz (e.g. exported with `ffmpeg`):

```bash
ffmpeg -i input.wav -f f32le -ar 16000 -ac 1 audio.pcm
cdd-voice --transcribe audio.pcm
cdd-voice --transcribe audio.pcm --json
```

---

## All flags

```
Usage: cdd-voice [OPTIONS]

Options:
  --mode <MODE>             stream | meeting  [default: stream]
  --model <MODEL>           tiny.en | base.en | small.en  [default: tiny.en]
  --silence-ms <MS>         Silence that ends an utterance  [default: 2000]
  --max-secs <SECS>         Max recording time per utterance  [default: 60]
  --json                    Emit JSON instead of pretty output
  --once                    Transcribe one utterance then exit
  --enroll <NAME>           Enroll a new speaker (records 10 s)
  --speakers                List enrolled speakers
  --transcribe <PATH>       Transcribe a PCM file instead of live mic
  -h, --help                Print help
  -V, --version             Print version
```

---

## Architecture

```
CpalAudioSource  →  SherpaVad (Silero)  →  SilenceGate
                                               ↓
                                    WhisperTranscriber (ggml Metal)
                                               ↓
                                    assign_speaker (cosine sim)
                                               ↓
                                         PipelineOutput
```

Source lives in `src/`. Key modules:

| Module | Purpose |
|--------|---------|
| `audio_capture` | `cpal` microphone capture, 48 kHz → 16 kHz decimation |
| `vad` | Silero VAD (`sherpa-onnx`) + energy-based `SilenceGate` |
| `transcribe` | `whisper-rs` wrapper, Metal GPU, loads model once |
| `diarize` | Feature extraction + cosine similarity speaker ID |
| `speaker_store` | JSON profiles on disk (`~/.config/cdd-desk/speakers/`) |
| `pipeline` | Single-shot capture→VAD→transcribe→identify |
| `model_manager` | Downloads models on first use |
