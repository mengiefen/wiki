//! LLM configuration endpoints.
//!
//! `GET /llm/config` — return the current provider config (without the API key).
//! `PUT /llm/config` — hot-swap the provider config at runtime.

use std::sync::Arc;

use axum::{extract::State, response::IntoResponse, Json};
use serde::Deserialize;
use serde_json::json;

use voime_llm::types::ProviderConfig;

use crate::{error::AppError, state::AppState};

// ── GET /llm/config ───────────────────────────────────────────────────────────

pub async fn get_config(
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, AppError> {
    let cfg = state.llm_config.read().await;
    match &*cfg {
        None => Ok(Json(json!({ "llm": null }))),
        Some(c) => Ok(Json(json!({
            "llm": {
                // Never return the API key.
                "base_url":       c.base_url,
                "model":          c.model,
                "timeout_secs":   c.timeout_secs,
                "temperature":    c.temperature,
                "enable_thinking": c.enable_thinking,
            }
        }))),
    }
}

// ── PUT /llm/config ───────────────────────────────────────────────────────────

/// Request body for `PUT /llm/config`.
#[derive(Deserialize)]
pub struct PutLlmConfig {
    /// Set to `null` explicitly to disable LLM processing.
    pub llm: Option<LlmConfigBody>,
}

#[derive(Deserialize)]
pub struct LlmConfigBody {
    pub base_url:        String,
    pub model:           String,
    pub api_key:         Option<String>,
    pub timeout_secs:    Option<u64>,
    pub temperature:     Option<f32>,
    pub enable_thinking: Option<bool>,
}

pub async fn put_config(
    State(state): State<Arc<AppState>>,
    Json(body): Json<PutLlmConfig>,
) -> Result<impl IntoResponse, AppError> {
    let new_cfg = body.llm.map(|b| ProviderConfig {
        base_url:        b.base_url,
        model:           b.model,
        api_key:         b.api_key.unwrap_or_else(|| "no-key".into()),
        timeout_secs:    b.timeout_secs.unwrap_or(30),
        temperature:     b.temperature,
        enable_thinking: b.enable_thinking,
    });

    *state.llm_config.write().await = new_cfg;
    Ok(Json(json!({ "ok": true })))
}
