//! `GET /health` — public liveness check (not auth-protected).
//! `GET /devices` — list available audio input devices.

use std::sync::Arc;

use axum::{extract::State, response::IntoResponse, Json};
use serde_json::json;

use crate::state::AppState;

/// `GET /health` — always returns 200 OK.  No auth required.
pub async fn health() -> impl IntoResponse {
    Json(json!({ "status": "ok" }))
}

/// `GET /devices` — list CPAL audio input device names.
///
/// Returns an array of strings: the host-reported display names of every
/// input device available on the system at call time.
pub async fn list_devices(_state: State<Arc<AppState>>) -> impl IntoResponse {
    // CPAL device enumeration is synchronous; run in a blocking thread so
    // we don't stall the Tokio runtime.
    let names = tokio::task::spawn_blocking(enumerate_input_devices)
        .await
        .unwrap_or_else(|_| vec!["<thread panicked>".to_string()]);

    Json(json!({ "devices": names }))
}

fn enumerate_input_devices() -> Vec<String> {
    use cpal::traits::{DeviceTrait, HostTrait};
    let host = cpal::default_host();
    let Ok(devices) = host.input_devices() else {
        return vec![];
    };
    #[allow(deprecated)]
    devices
        .filter_map(|d| d.name().ok())
        .collect()
}
