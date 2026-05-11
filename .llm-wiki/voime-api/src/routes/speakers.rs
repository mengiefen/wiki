//! Speaker enrollment and management endpoints.
//!
//! `GET    /speakers`         — list enrolled speaker profiles.
//! `POST   /speakers`         — enroll a new speaker from a WAV upload.
//! `DELETE /speakers/{id}`    — remove an enrolled speaker profile.

use std::sync::Arc;

use axum::{
    extract::{Path, State},
    response::IntoResponse,
    Json,
};
use serde_json::json;

use voime::speaker_store::SpeakerStoreError;

use crate::{audio::wav_to_pcm, error::AppError, state::AppState};

// ── GET /speakers ─────────────────────────────────────────────────────────────

pub async fn list_speakers(
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, AppError> {
    let store = state.speaker_store.lock().await;
    let profiles = store
        .list()
        .map_err(|e| AppError::internal(e.to_string()))?;

    let items: Vec<_> = profiles
        .iter()
        .map(|p| {
            json!({
                "id":           p.id,
                "name":         p.name,
                "sample_count": p.sample_count,
                "enrolled_at":  p.enrolled_at,
            })
        })
        .collect();

    Ok(Json(json!({ "speakers": items })))
}

// ── POST /speakers ────────────────────────────────────────────────────────────
//
// Multipart body:
//   name  : text field — speaker display name
//   audio : WAV file   — 16 kHz mono, ~10 s of clean speech

pub async fn enroll_speaker(
    State(state): State<Arc<AppState>>,
    mut multipart: axum::extract::Multipart,
) -> Result<impl IntoResponse, AppError> {
    let mut name: Option<String> = None;
    let mut wav_bytes: Option<Vec<u8>> = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::bad_request(e.to_string()))?
    {
        match field.name() {
            Some("name") => {
                name = Some(
                    field
                        .text()
                        .await
                        .map_err(|e| AppError::bad_request(e.to_string()))?,
                );
            }
            Some("audio") => {
                wav_bytes = Some(
                    field
                        .bytes()
                        .await
                        .map_err(|e| AppError::bad_request(e.to_string()))?
                        .to_vec(),
                );
            }
            _ => {}
        }
    }

    let name = name.ok_or_else(|| AppError::bad_request("missing 'name' field"))?;
    let bytes = wav_bytes.ok_or_else(|| AppError::bad_request("missing 'audio' field"))?;

    // Decode WAV → f32 PCM (blocking).
    let samples = tokio::task::spawn_blocking(move || wav_to_pcm(&bytes))
        .await
        .map_err(|e| AppError::internal(e.to_string()))?
        .map_err(|e| AppError::bad_request(e.to_string()))?;

    // Build a single embedding vector from the raw PCM mean (placeholder).
    // A production implementation would use a speaker-embedding model here.
    let embedding = build_simple_embedding(&samples);

    let mut store = state.speaker_store.lock().await;
    let id = store
        .enroll(&name, vec![embedding])
        .map_err(|e| AppError::internal(e.to_string()))?;

    Ok(Json(json!({ "id": id, "name": name })))
}

// ── DELETE /speakers/{id} ────────────────────────────────────────────────────

pub async fn delete_speaker(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, AppError> {
    let mut store = state.speaker_store.lock().await;
    store.remove(&id).map_err(|e| match e {
        SpeakerStoreError::NotFound(_) => AppError::not_found(format!("speaker '{id}' not found")),
        other => AppError::internal(other.to_string()),
    })?;
    Ok(Json(json!({ "deleted": id })))
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/// Minimal embedding: normalised mean energy per 160-sample (10 ms) frame.
/// Replace with a proper speaker-embedding model for production use.
fn build_simple_embedding(samples: &[f32]) -> Vec<f32> {
    const FRAME: usize = 160;
    samples
        .chunks(FRAME)
        .map(|f| f.iter().map(|s| s * s).sum::<f32>().sqrt() / f.len() as f32)
        .collect()
}
