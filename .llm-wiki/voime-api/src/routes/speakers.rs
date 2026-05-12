//! Speaker enrollment and management endpoints.
//!
//! `GET    /speakers`                   — list enrolled speaker profiles.
//! `POST   /speakers`                   — enroll a new speaker from a WAV upload.
//! `PUT    /speakers/{id}/embeddings`   — add an additional sample to an existing speaker.
//! `DELETE /speakers/{id}`              — remove an enrolled speaker profile.

use std::{path::PathBuf, sync::Arc};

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

    let name  = name.ok_or_else(|| AppError::bad_request("missing 'name' field"))?;
    let bytes = wav_bytes.ok_or_else(|| AppError::bad_request("missing 'audio' field"))?;

    // Require a configured embedding model; 503 if absent.
    let model_path = state
        .embedding_model_path
        .clone()
        .ok_or_else(|| AppError::service_unavailable("speaker embedding model not configured"))?;

    // Decode WAV → f32 PCM and extract embedding (both CPU-bound → spawn_blocking).
    let embedding = extract_embedding(bytes, model_path).await?;

    let mut store = state.speaker_store.lock().await;
    let id = store
        .enroll(&name, vec![embedding])
        .map_err(|e| AppError::internal(e.to_string()))?;

    Ok(Json(json!({ "id": id, "name": name })))
}

// ── PUT /speakers/{id}/embeddings ─────────────────────────────────────────────
//
// Append an additional audio sample to an existing speaker profile.
// Multipart body:
//   audio : WAV file — 16 kHz mono, ~10 s of clean speech

pub async fn add_speaker_embedding(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    mut multipart: axum::extract::Multipart,
) -> Result<impl IntoResponse, AppError> {
    let mut wav_bytes: Option<Vec<u8>> = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::bad_request(e.to_string()))?
    {
        if field.name() == Some("audio") {
            wav_bytes = Some(
                field
                    .bytes()
                    .await
                    .map_err(|e| AppError::bad_request(e.to_string()))?
                    .to_vec(),
            );
        }
    }

    let bytes = wav_bytes.ok_or_else(|| AppError::bad_request("missing 'audio' field"))?;

    let model_path = state
        .embedding_model_path
        .clone()
        .ok_or_else(|| AppError::service_unavailable("speaker embedding model not configured"))?;

    let embedding = extract_embedding(bytes, model_path).await?;

    let mut store = state.speaker_store.lock().await;
    store.add_embedding(&id, embedding).map_err(|e| match e {
        SpeakerStoreError::NotFound(_) => AppError::not_found(format!("speaker '{id}' not found")),
        other => AppError::internal(other.to_string()),
    })?;

    Ok(Json(json!({ "id": id, "added": true })))
}

// ── DELETE /speakers/{id} ─────────────────────────────────────────────────────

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

/// Decode WAV bytes and extract a neural speaker embedding.
///
/// Runs both the WAV decode and the neural inference in `spawn_blocking` since
/// both are CPU-bound and `SherpaEmbeddingExtractor` is created locally (no
/// Send requirement on the extractor itself).
async fn extract_embedding(wav_bytes: Vec<u8>, model_path: PathBuf) -> Result<Vec<f32>, AppError> {
    tokio::task::spawn_blocking(move || -> anyhow::Result<Vec<f32>> {
        use voime::embedding::{EmbeddingExtractor, SherpaEmbeddingExtractor};
        let samples = wav_to_pcm(&wav_bytes)?;
        let mut ext = SherpaEmbeddingExtractor::new(&model_path)?;
        ext.extract(&samples, 16_000)
    })
    .await
    .map_err(|e| AppError::internal(e.to_string()))?
    .map_err(|e| AppError::internal(e.to_string()))
}
