//! Session history endpoints.
//!
//! `GET /sessions`                      — list all sessions (newest first).
//! `GET /sessions/{id}/utterances`      — utterances for one session.

use std::sync::Arc;

use axum::{
    extract::{Path, State},
    response::IntoResponse,
    Json,
};
use serde_json::json;

use voime::session_store::{get_utterances_at, list_sessions_at};

use crate::{error::AppError, state::AppState};

// ── GET /sessions ─────────────────────────────────────────────────────────────

pub async fn list_sessions(
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, AppError> {
    let path = state.db_path.clone();
    let sessions = tokio::task::spawn_blocking(move || list_sessions_at(&path))
        .await
        .map_err(|e| AppError::internal(e.to_string()))?
        .map_err(AppError::Internal)?;

    Ok(Json(json!({ "sessions": sessions })))
}

// ── GET /sessions/{id}/utterances ─────────────────────────────────────────────

pub async fn get_utterances(
    State(state): State<Arc<AppState>>,
    Path(id): Path<i64>,
) -> Result<impl IntoResponse, AppError> {
    let path = state.db_path.clone();
    let utterances = tokio::task::spawn_blocking(move || get_utterances_at(&path, id))
        .await
        .map_err(|e| AppError::internal(e.to_string()))?
        .map_err(AppError::Internal)?;

    if utterances.is_empty() {
        // Could be a valid empty session OR an unknown ID; either way return [].
    }

    Ok(Json(json!({
        "session_id": id,
        "utterances": utterances,
    })))
}
