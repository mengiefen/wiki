# Diarization — Implementation Reference

> **Status: fully implemented** (as of 2026-05-13).  
> This file was the original planning doc; it is kept here for historical context.  
> See [voime-main/README.md](voime-main/README.md) for the operational guide and  
> [`docs/DIARIZATION.md`](docs/DIARIZATION.md) for the technical reference.

---

# Original Planning Notes (archived)

## State at planning time (What Was Broken)

### Critical bugs

1. **Mismatched embedding spaces** — enrollment (`build_simple_embedding` in `voime-api/src/routes/speakers.rs:124`) computes normalised mean energy per 160-sample frame. Identification (`extract_features` in `voime-main/src/diarize.rs:18`) computes RMS + ZCR + spectral centroid + low-band ratio. These are incompatible. Enroll and identify never match.

2. **Streaming routes are hardcoded to `speaker: None`** — `stream.rs:325`, `stream.rs:364`, `meeting.rs:161`, `transcribe.rs:89`. Diarization is completely disabled on all live/streaming paths.

3. **Single label per utterance** — `pipeline.rs:155–161` calls `extract_features` once on the entire utterance buffer. One speaker label is stamped on all segments. Mid-utterance speaker changes are invisible.

4. **`add_embedding` is unreachable from HTTP** — `SpeakerStore::add_embedding` exists but no route calls it. Multi-sample enrollment is dead code.

### What actually works
- `SpeakerStore` CRUD + cosine similarity identification (`speaker_store.rs`)
- `SherpaVad` Silero wrapper (`vad.rs:102`)
- Feature extraction math (RMS, ZCR, spectral centroid) — correct but not speaker-discriminative
- Speaker management HTTP API (`GET/POST/DELETE /speakers`)

---

## Target Architecture

```
audio stream
    │
    ▼
SherpaVad (Silero)          ← already working
    │  speech segments
    ▼
SpeakerEmbeddingExtractor   ← NEW: sherpa-rs neural embeddings
    │  d-vector per segment
    ▼
EmbeddingManager.search()   ← already in sherpa-rs, replaces hand-rolled cosine
    │  speaker label or "unknown"
    ▼
VoiceSegment { speaker }    ← already exists, just needs populating
```

For **offline / file** diarization (batch, full file):

```
audio file
    │
    ▼
OfflineSpeakerDiarization   ← NEW: sherpa-rs Diarize (pyannote + eres2net + clustering)
    │  Vec<(start, end, speaker_id)>
    ▼
merge with whisper transcript segments by time overlap
    │
    ▼
VoiceSegment { speaker }
```

---

## Required Models

Download to a `models/` directory (paths configurable via `VoiceConfig`):

| Model | URL | Size | Purpose |
|---|---|---|---|
| `sherpa-onnx-pyannote-segmentation-3-0/model.onnx` | github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-segmentation-models | ~17 MB | Offline segmentation |
| `3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx` | github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models | ~25 MB | Speaker embeddings (EN works despite zh-cn name) |
| `nemo_en_speakerverification_speakernet.onnx` | github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models | ~7 MB | Alternative EN embedding model |
| `silero_vad.onnx` | already used | — | VAD (already working) |

---

## Implementation Plan

### Phase 1 — Fix embedding mismatch (unblocks enrollment)

**File: `voime-api/src/routes/speakers.rs`**
- Replace `build_simple_embedding` placeholder with `sherpa_rs::speaker_id::EmbeddingExtractor`
- Add `embedding_model: PathBuf` to `AppState` (from `VoiceConfig`)
- `enroll_speaker`: decode WAV → extract neural embedding → `store.enroll`
- Add `PUT /speakers/{id}/embeddings` route that calls `store.add_embedding` (multi-sample enrollment)

**File: `voime-main/src/diarize.rs`**
- Replace `extract_features` + `cosine_sim` with `sherpa_rs::speaker_id::EmbeddingExtractor`
- Replace `assign_speaker` with `sherpa_rs::embedding_manager::EmbeddingManager::search`
- Delete `FEATURE_DIM`, `FeatureVector`, hand-rolled DFT code

**File: `voime-main/src/types.rs`**
- Add `embedding_model: Option<PathBuf>` to `VoiceConfig`

### Phase 2 — Per-segment streaming diarization

**File: `voime-main/src/pipeline.rs`**
- Move speaker identification inside the segment loop (currently at utterance level)
- For each VAD segment: extract embedding → `embedding_manager.search(threshold)` → label segment
- If no match and `auto_enroll: true`: register as new anonymous speaker

**Files: `voime-api/src/routes/stream.rs`, `meeting.rs`, `transcribe.rs`**
- Remove `speaker: None` hardcoding
- Thread `EmbeddingExtractor` + `EmbeddingManager` through the streaming pipeline
- Stamp `VoiceSegment::speaker` from diarization result

### Phase 3 — Offline / file diarization (batch)

**New file: `voime-main/src/offline_diarize.rs`**
- Wrap `sherpa_rs::diarize::Diarize` with config from `VoiceConfig`
- `fn diarize_file(path: &Path, config: &DiarizeConfig) -> Vec<DiarizeSegment>`
- `struct DiarizeSegment { start: f32, end: f32, speaker: String }`

**New route: `POST /diarize`**
- Accept WAV upload
- Run `OfflineSpeakerDiarization` (pyannote segmentation + eres2net embedding + fast clustering)
- Return JSON array of `{ start, end, speaker }` segments

**Merge function**
- `fn merge_transcript_with_diarization(utterances, diarize_segments) -> Vec<VoiceSegment>`
- For each utterance: find overlapping diarize segment by time, assign speaker label

### Phase 4 — Config + model management

**File: `voime-main/src/types.rs` `VoiceConfig`**
```rust
pub struct DiarizeConfig {
    pub segmentation_model: PathBuf,   // pyannote model.onnx
    pub embedding_model:    PathBuf,   // eres2net or speakernet .onnx
    pub num_speakers:       i32,       // -1 = auto
    pub cluster_threshold:  f32,       // used when num_speakers == -1, default 0.5
    pub min_duration_on:    f32,       // default 0.3s
    pub min_duration_off:   f32,       // default 0.5s
    pub id_threshold:       f32,       // cosine sim threshold for known-speaker match
    pub auto_enroll:        bool,      // register unknowns as new speakers automatically
}
```

---

## Dependency Changes

Add to `voime-main/Cargo.toml` and `voime-api/Cargo.toml`:
```toml
sherpa-rs = { version = "0.x", features = ["diarize", "speaker-id"] }
```

Check `sherpa-rs` version on crates.io — it may already be present as `sherpa_onnx` or require a feature flag.

---

## Testing Plan

| Test | What it verifies |
|---|---|
| Enroll two distinct speakers, identify each | Phase 1 embedding fix |
| Audio with two alternating speakers → per-segment labels | Phase 2 streaming fix |
| Batch WAV with 4 speakers → `POST /diarize` → correct segment count | Phase 3 offline |
| `num_speakers: -1` auto-detect on 2-speaker file | Phase 4 config |
| Enroll speaker, unknown voice → `None` returned | Threshold gate |

Test audio files to download:
- `0-four-speakers-zh.wav` (sherpa-onnx releases, 4-speaker reference)
- Any 2-speaker EN file (e.g. interview)

---

## Priority Order

1. **Phase 1** — fixes the enrollment/identification mismatch. Without this nothing else works.
2. **Phase 2** — makes live transcription actually label speakers.
3. **Phase 3** — offline batch diarization, nicest feature for recorded meetings.
4. **Phase 4** — polish config/API surface.
