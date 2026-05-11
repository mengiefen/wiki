//! Model management endpoints.
//!
//! `GET  /models`              — list all known models with their on-disk status.
//! `POST /models/{name}/ensure` — download a model if not already present.

use std::sync::Arc;

use axum::{
    extract::{Path, State},
    response::IntoResponse,
    Json,
};
use serde::Serialize;
use serde_json::json;

use voime::{
    model_manager::{ModelManager, ModelStatus},
    types::{VoiceConfig, WhisperModel},
};

use crate::{error::AppError, state::AppState};

// ── Known models (all 6 variants) ────────────────────────────────────────────

const ALL_MODELS: &[WhisperModel] = &[
    WhisperModel::TinyEn,
    WhisperModel::BaseEn,
    WhisperModel::SmallEn,
    WhisperModel::Tiny,
    WhisperModel::Base,
    WhisperModel::Small,
];

#[derive(Serialize)]
struct ModelInfo {
    name:    &'static str,
    status:  &'static str,
    loaded:  bool,
    size_mb: u64,
}

// ── GET /models ───────────────────────────────────────────────────────────────

pub async fn list_models(
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, AppError> {
    let voice_config = Arc::clone(&state.voice_config);
    let loaded = state.model_pool.loaded_models();

    let infos = tokio::task::spawn_blocking(move || {
        ALL_MODELS
            .iter()
            .map(|&m| {
                let cfg = VoiceConfig::default_with_model(m);
                let mgr = ModelManager::new(cfg).expect("ModelManager::new");
                let status_str = match mgr.model_status() {
                    ModelStatus::Present => "present",
                    ModelStatus::Missing  => "missing",
                    ModelStatus::Corrupt  => "corrupt",
                };
                let size_mb = voice_config.models_dir
                    .join(m.file_name())
                    .metadata()
                    .map(|md| md.len() / 1_048_576)
                    .unwrap_or(0);
                ModelInfo {
                    name:   model_name(m),
                    status: status_str,
                    loaded: loaded.contains(&m),
                    size_mb,
                }
            })
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|e| AppError::internal(e.to_string()))?;

    Ok(Json(json!({ "models": infos })))
}

// ── POST /models/{name}/ensure ────────────────────────────────────────────────

pub async fn ensure_model(
    State(state): State<Arc<AppState>>,
    Path(name): Path<String>,
) -> Result<impl IntoResponse, AppError> {
    let model = WhisperModel::from_str(&name)
        .ok_or_else(|| AppError::not_found(format!("unknown model '{name}'")))?;

    let cfg = VoiceConfig::default_with_model_and_language(
        model,
        state.voice_config.language,
    );
    // Copy models_dir from shared config so downloads land in the right place.
    let cfg = VoiceConfig {
        models_dir: state.voice_config.models_dir.clone(),
        speakers_dir: state.voice_config.speakers_dir.clone(),
        ..cfg
    };

    tokio::task::spawn_blocking(move || -> anyhow::Result<()> {
        // We need an async context for download_model, so spin up a
        // current_thread runtime inside the blocking task.
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()?
            .block_on(async {
                let mgr = ModelManager::new(cfg)?;
                mgr.ensure_whisper_model().await?;
                mgr.ensure_vad_model().await?;
                Ok(())
            })
    })
    .await
    .map_err(|e| AppError::internal(e.to_string()))?
    .map_err(AppError::Internal)?;

    Ok(Json(json!({
        "model":  name,
        "status": "present",
    })))
}

// ── Helpers ───────────────────────────────────────────────────────────────────

fn model_name(m: WhisperModel) -> &'static str {
    match m {
        WhisperModel::TinyEn  => "tiny.en",
        WhisperModel::BaseEn  => "base.en",
        WhisperModel::SmallEn => "small.en",
        WhisperModel::Tiny    => "tiny",
        WhisperModel::Base    => "base",
        WhisperModel::Small   => "small",
    }
}
