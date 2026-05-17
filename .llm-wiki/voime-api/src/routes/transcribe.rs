//! `POST /transcribe` — transcribe an uploaded WAV file.
//!
//! Accepts a multipart upload with two fields:
//!   `audio`  — WAV file (16 kHz, mono or stereo; other rates → 400)
//!   `model`  — optional model name (defaults to server default)
//!
//! Returns all utterances from the file along with the merged full text.

use std::sync::Arc;

use axum::{extract::State, response::IntoResponse, Json};
use serde_json::json;

use voime::{
    offline_diarize::{merge_with_transcript, OfflineDiarizer},
    transcribe::TranscribeRequest,
    types::VoiceSegment,
};

use crate::{audio::wav_to_pcm, error::AppError, state::AppState, types::ApiUtterance};

pub async fn transcribe(
    State(state): State<Arc<AppState>>,
    mut multipart: axum::extract::Multipart,
) -> Result<impl IntoResponse, AppError> {
    let mut wav_bytes: Option<Vec<u8>> = None;
    let mut model_name: Option<String> = None;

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
            Some("model") => {
                model_name = Some(
                    field
                        .text()
                        .await
                        .map_err(|e| AppError::bad_request(e.to_string()))?,
                );
            }
            _ => {}
        }
    }

    let bytes = wav_bytes.ok_or_else(|| AppError::bad_request("missing 'audio' field"))?;

    // Resolve model from pool.
    let requested_model = model_name
        .as_deref()
        .map(|s| {
            voime::types::WhisperModel::from_str(s)
                .ok_or_else(|| AppError::bad_request(format!("unknown model '{s}'")))
        })
        .transpose()?;

    let transcriber = state.model_pool.get(requested_model).ok_or_else(|| {
        AppError::bad_request(format!(
            "model '{}' is not loaded in the pool",
            model_name.as_deref().unwrap_or("<default>")
        ))
    })?;

    // Grab diarization config before moving state into the closure.
    let diarize_paths = state
        .segmentation_model_path
        .as_ref()
        .zip(state.batch_embedding_model_path.as_ref())
        .map(|(s, e)| (s.clone(), e.clone()));
    let num_speakers = state.voice_config.diarize.num_speakers;
    let cluster_threshold = state.voice_config.diarize.cluster_threshold;

    // Decode + transcribe + optionally diarize (all CPU-bound).
    let utterances = tokio::task::spawn_blocking(move || -> anyhow::Result<Vec<ApiUtterance>> {
        let samples = wav_to_pcm(&bytes)?;
        let req = TranscribeRequest::from_pcm(
            if diarize_paths.is_some() {
                samples.clone()
            } else {
                samples.clone()
            },
            16_000,
        );
        let resp = transcriber.transcribe(&req)?;
        let mut utts: Vec<ApiUtterance> = resp
            .segments
            .into_iter()
            .map(|seg| ApiUtterance {
                raw_text: seg.text.trim().to_string(),
                polished_text: None,
                speaker: None,
                translation_text: None,
                start_ms: seg.start_ms,
                end_ms: seg.end_ms,
                confidence: seg.confidence,
            })
            .collect();

        // Post-hoc diarization — stamp speaker labels by time overlap.
        if let Some((seg_path, emb_path)) = diarize_paths {
            if let Ok(mut d) =
                OfflineDiarizer::new(&seg_path, &emb_path, num_speakers, cluster_threshold)
            {
                if let Ok(diarize_segs) = d.process(samples) {
                    let voice_segs: Vec<VoiceSegment> = utts
                        .iter()
                        .map(|u| VoiceSegment {
                            text: u.raw_text.clone(),
                            start_ms: u.start_ms,
                            end_ms: u.end_ms,
                            speaker: None,
                            confidence: u.confidence,
                        })
                        .collect();
                    let labeled = merge_with_transcript(&voice_segs, &diarize_segs);
                    for (u, s) in utts.iter_mut().zip(labeled.iter()) {
                        u.speaker = s.speaker.clone();
                    }
                }
            }
        }

        Ok(utts)
    })
    .await
    .map_err(|e| AppError::internal(e.to_string()))?
    .map_err(AppError::Internal)?;

    let full_text: String = utterances
        .iter()
        .map(|u| u.raw_text.as_str())
        .collect::<Vec<_>>()
        .join(" ");

    Ok(Json(json!({
        "text":       full_text,
        "utterances": utterances,
    })))
}
