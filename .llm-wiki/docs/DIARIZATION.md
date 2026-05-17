# Voime — Speaker Diarization Technical Reference

Two complementary diarization systems work in parallel. Both are backed by
`sherpa-rs` ONNX models and are fully offline.

---

## 1. Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────────┐
│  Real-time (stream / TUI)           Batch (meeting / POST /diarize)     │
│                                                                         │
│  audio window                       full recording buffer               │
│       │                                      │                          │
│  SherpaVad (Silero)             WhisperTranscriber                      │
│       │ speech segment              │  Vec<VoiceSegment>                │
│  SherpaEmbeddingExtractor            │                                  │
│   (speakernet ONNX)             OfflineDiarizer                         │
│       │ d-vector                (pyannote + eres2net + clustering)      │
│  SpeakerStore::identify()            │  Vec<DiarizeSegment>             │
│       │ name / None             merge_with_transcript()                  │
│       ▼                              │                                  │
│  VoiceSegment { speaker }       VoiceSegment { speaker }                │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Models

All models live under `~/.local/share/cdd-desk/voice-models/` by default.
Downloaded automatically by `voime download-models`.

| Model file | Purpose | Size |
|---|---|---|
| `nemo_en_speakerverification_speakernet.onnx` | Real-time speaker embedding (speakernet) | ~7 MB |
| `sherpa-onnx-pyannote-segmentation-3-0/model.onnx` | Offline segmentation (pyannote) — from `.tar.bz2` | ~17 MB |
| `3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx` | Offline speaker embedding (eres2net) | ~25 MB |

Override paths with CLI flags:
```
--embedding-model PATH
--segmentation-model PATH
--batch-embedding-model PATH
```

Startup prints a yellow warning for any missing model. Startup does **not** abort — diarization is gracefully skipped.

---

## 3. Real-Time Diarization (stream / TUI modes)

### Flow

1. VAD segment detected → buffer filled with speech PCM.
2. `SherpaEmbeddingExtractor::extract(samples, 16_000)` → `Vec<f32>` d-vector.
3. `SpeakerStore::identify(embedding, threshold)` → `Option<String>` (cosine similarity ≥ threshold wins).
4. If no match and `--auto-enroll`: enroll as `auto_NNN`, return that name.
5. Label stamped on the top-level utterance `speaker` field.

### Key types

| Type | File | Role |
|---|---|---|
| `EmbeddingExtractor` (trait) | `src/embedding.rs` | `extract(&[f32], u32) → Vec<f32>` |
| `SherpaEmbeddingExtractor` | `src/embedding.rs` | Production impl — wraps `sherpa_rs::speaker_id` |
| `SpeakerStore` | `src/speaker_store.rs` | JSON-on-disk profile store + cosine-sim search |
| `assign_speaker` | `src/diarize.rs` | Thin wrapper over `store.identify()` |
| `SegmentDiarizer` | `src/segment_diarize.rs` | Stateful per-segment wrapper (used by `Pipeline`) |

### Threshold

`id_threshold` (default `0.72`, cosine similarity). Set in `DiarizeConfig` or override via future config file.

### Enrollment

```bash
voime --enroll Alice      # records ~10 s, saves profile under ~/.config/cdd-desk/speakers/
```

Multiple enrollment samples per speaker are supported via `SpeakerStore::add_embedding`.  
The API also exposes `PUT /speakers/{id}/embeddings` for WAV-based enrollment.

### Auto-enroll

```bash
voime --auto-enroll --mode stream
```

When enabled and a voice does not match any enrolled profile:
- A new profile `auto_NNN` (where N = current profile count) is created and persisted.
- Subsequent segments from the same voice match the new profile.
- Works with an **empty** speaker store — no pre-enrollment required.

> **Note:** The extractor loads on startup whenever `--auto-enroll` is set, even if no
> speakers are enrolled. Without this flag AND with no enrolled speakers, the extractor
> is skipped entirely to avoid loading an unused 7 MB model.

---

## 4. Offline Batch Diarization

### Flow

1. Full audio buffer available (after recording stops).
2. `OfflineDiarizer::new(seg_model, emb_model, num_speakers, cluster_threshold)`.
3. `diarizer.process(samples)` → `Vec<DiarizeSegment> { start, end, speaker }`.
4. `merge_with_transcript(utterances, diarize_segs)` → re-labels each `VoiceSegment` by maximum time-overlap.

### Merge logic

For each `VoiceSegment`, find the `DiarizeSegment` with the greatest millisecond intersection. That segment's `speaker` label wins. Segments with zero overlap keep `speaker: None`.

### Configuration

| Field | Default | Description |
|---|---|---|
| `num_speakers` | `-1` | `-1` = auto-detect via clustering; `>0` = fixed |
| `cluster_threshold` | `0.5` | Similarity threshold used when `num_speakers == -1` |
| `min_duration_on` | `0.3 s` | Minimum speech segment to keep |
| `min_duration_off` | `0.5 s` | Minimum silence gap between segments |

### API route: `POST /diarize`

```
POST /diarize
Content-Type: multipart/form-data

  audio         WAV file (16 kHz mono, required)
  num_speakers  integer (optional, default -1)
  threshold     float   (optional, default from config)
```

Response:
```json
{
  "segments": [
    { "start": 0.0,  "end": 2.3,  "speaker": "speaker_0" },
    { "start": 2.5,  "end": 5.1,  "speaker": "speaker_1" }
  ]
}
```

Returns `503` with an actionable message if either model is absent at startup.

---

## 5. Wiring in `voime-api`

`AppState` carries:

```rust
embedding_model_path:        Option<PathBuf>,   // speakernet
segmentation_model_path:     Option<PathBuf>,   // pyannote
batch_embedding_model_path:  Option<PathBuf>,   // eres2net
```

All three are resolved at startup via `fs::exists()`. Missing models produce `Option::None`; routes that need them return `503`.

The `POST /transcribe` and `POST /meeting` (WebSocket) routes run `OfflineDiarizer` in `spawn_blocking` on the full PCM buffer after transcription. Diarization is **best-effort** — failures are silently swallowed and speaker labels remain `None`.

---

## 6. Known Limitations

| Limitation | Detail |
|---|---|
| Real-time stream auto-enroll is sequential | Auto-enrolled names are `auto_NNN`; not merged with offline cluster labels |
| Offline diarization on very short audio | `< 1 s` may produce no segments; merge returns `speaker: None` |
| eres2net model named `zh-cn` | Works for English — the naming is historical; the model is language-agnostic |
| No cross-session speaker identity | Each session re-identifies from enrolled profiles; no incremental embedding updates at runtime |
| `pipeline.rs` offline diarizer creates a new extractor per run | Building the ONNX session has ~100 ms overhead on first call |

---

## 7. Testing

Unit tests (no models required):
```bash
cargo test -p voime                  # 28 tests, all green
```

Model-gated integration tests (run with real ONNX files):
```bash
VOIME_TEST_MODELS_DIR=~/.local/share/cdd-desk/voice-models \
  cargo test -p voime -- --include-ignored
```

Tests cover:
- `cosine_similarity` (zero-norm, identical, orthogonal)
- `SegmentDiarizer::identify` (empty store, known speaker, below threshold, auto-enroll, auto-enroll index)
- `merge_with_transcript` (empty inputs, exact overlap, no overlap, greatest-overlap selection, multi-utterance)
- `SherpaEmbeddingExtractor` (dim stability, same-signal similarity ≥ 0.99)
- `OfflineDiarizer` (segments sorted by start time)

---

## 8. File Map

```
voime-main/src/
  embedding.rs          EmbeddingExtractor trait + SherpaEmbeddingExtractor + cosine_similarity
  diarize.rs            assign_speaker() — thin SpeakerStore::identify wrapper
  segment_diarize.rs    SegmentDiarizer — stateful per-segment wrapper used by Pipeline
  offline_diarize.rs    OfflineDiarizer + DiarizeSegment + merge_with_transcript
  speaker_store.rs      SpeakerStore — JSON profiles + cosine-sim search
  types.rs              DiarizeConfig (num_speakers, thresholds, auto_enroll, model paths)
  pipeline.rs           Pipeline::with_diarizer() + Pipeline::with_offline_diarizer()
  model_manager.rs      ensure_speakernet_model() / ensure_segmentation_model() / ensure_batch_embedding_model()
  main.rs               CLI flags --embedding-model / --segmentation-model / --batch-embedding-model / --auto-enroll

voime-api/src/
  state.rs              AppState { embedding_model_path, segmentation_model_path, batch_embedding_model_path }
  routes/speakers.rs    POST /speakers / PUT /speakers/{id}/embeddings — enrollment
  routes/diarize.rs     POST /diarize — offline batch
  routes/transcribe.rs  POST /transcribe — transcribe + diarize per request
  routes/meeting.rs     WebSocket /meeting — streaming + post-session diarization
```
