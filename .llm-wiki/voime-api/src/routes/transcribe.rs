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

use voime::transcribe::{TranscribeRequest, Transcriber};

use crate::{
    audio::wav_to_pcm,
    error::AppError,
    state::AppState,
    types::ApiUtterance,
};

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

    let transcriber = state
        .model_pool
        .get(requested_model)
        .ok_or_else(|| {
            AppError::bad_request(format!(
                "model '{}' is not loaded in the pool",
                model_name.as_deref().unwrap_or("<default>")
            ))
        })?;

    // Decode + transcribe in blocking thread (both CPU-bound).
    let utterances = tokio::task::spawn_blocking(move || -> anyhow::Result<Vec<ApiUtterance>> {
        let samples = wav_to_pcm(&bytes)?;
        let req = TranscribeRequest::from_pcm(samples, 16_000);
        let resp = transcriber.transcribe(&req)?;
        let utts = resp
            .segments
            .into_iter()
            .map(|seg| ApiUtterance {
                raw_text:         seg.text.trim().to_string(),
                polished_text:    None,
                speaker:          None,
                translation_text: None,
                start_ms:         seg.start_ms,
                end_ms:           seg.end_ms,
                confidence:       seg.confidence,
            })
            .collect();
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
