//! Offline batch speaker diarization endpoint.
//!
//! `POST /diarize`
//!
//! Accepts a multipart upload and returns time-stamped speaker segments.
//!
//! # Multipart fields
//! | Field          | Type | Required | Description                                    |
//! |----------------|------|----------|------------------------------------------------|
//! | `audio`        | WAV  | yes      | 16 kHz mono audio to diarize                   |
//! | `num_speakers` | text | no       | Expected speaker count; default `-1` (auto)    |
//! | `threshold`    | text | no       | Clustering threshold; default `0.5`            |
//!
//! # Response
//! ```json
//! {
//!   "segments": [
//!     { "start": 0.0, "end": 2.3, "speaker": "speaker_0" },
//!     { "start": 2.5, "end": 5.1, "speaker": "speaker_1" }
//!   ]
//! }
//! ```

use std::sync::Arc;

use axum::{extract::State, response::IntoResponse, Json};
use serde_json::json;

use voime::offline_diarize::OfflineDiarizer;

use crate::{audio::wav_to_pcm, error::AppError, state::AppState};

// ── POST /diarize ─────────────────────────────────────────────────────────────

pub async fn diarize(
    State(state): State<Arc<AppState>>,
    mut multipart: axum::extract::Multipart,
) -> Result<impl IntoResponse, AppError> {
    let mut wav_bytes: Option<Vec<u8>> = None;
    let mut num_speakers: i32 = -1;
    let mut threshold:   f32  = state.voice_config.diarize.cluster_threshold;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::bad_request(e.to_string()))?
    {
        match field.name() {
            Some("audio") => {
                wav_bytes = Some(
                    field
                        .bytes()
                        .await
                        .map_err(|e| AppError::bad_request(e.to_string()))?
                        .to_vec(),
                );
            }
            Some("num_speakers") => {
                let s = field
                    .text()
                    .await
                    .map_err(|e| AppError::bad_request(e.to_string()))?;
                num_speakers = s
                    .trim()
                    .parse()
                    .map_err(|_| AppError::bad_request("num_speakers must be an integer"))?;
            }
            Some("threshold") => {
                let s = field
                    .text()
                    .await
                    .map_err(|e| AppError::bad_request(e.to_string()))?;
                threshold = s
                    .trim()
                    .parse()
                    .map_err(|_| AppError::bad_request("threshold must be a float"))?;
            }
            _ => {}
        }
    }

    let bytes = wav_bytes.ok_or_else(|| AppError::bad_request("missing 'audio' field"))?;

    // Paths to the diarization models.
    let seg_model = state.voice_config.diarize.segmentation_model.clone();
    let emb_model = state.voice_config.diarize.batch_embedding_model.clone();

    if !seg_model.exists() {
        return Err(AppError::service_unavailable(format!(
            "segmentation model not found at {}",
            seg_model.display()
        )));
    }
    if !emb_model.exists() {
        return Err(AppError::service_unavailable(format!(
            "diarization embedding model not found at {}",
            emb_model.display()
        )));
    }

    // Decode + diarize in a blocking task (CPU-bound).
    let segments = tokio::task::spawn_blocking(move || -> anyhow::Result<Vec<_>> {
        let samples = wav_to_pcm(&bytes)?;
        let mut d = OfflineDiarizer::new(&seg_model, &emb_model, num_speakers, threshold)?;
        d.process(samples)
    })
    .await
    .map_err(|e| AppError::internal(e.to_string()))?
    .map_err(|e| AppError::internal(e.to_string()))?;

    let out: Vec<_> = segments
        .iter()
        .map(|s| json!({ "start": s.start, "end": s.end, "speaker": s.speaker }))
        .collect();

    Ok(Json(json!({ "segments": out })))
}
