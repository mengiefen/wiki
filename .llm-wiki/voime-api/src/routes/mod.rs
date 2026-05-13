//! Router assembly — wires all route modules into a single `axum::Router`.

use std::sync::Arc;

use axum::{
    middleware,
    routing::{delete, get, post, put},
    Router,
};
use tower_http::{cors::CorsLayer, trace::TraceLayer};

use crate::{auth::bearer_auth, state::AppState};

pub mod devices;
pub mod diarize;
pub mod llm;
pub mod meeting;
pub mod models;
pub mod sessions;
pub mod speakers;
pub mod stream;
pub mod transcribe;

/// Build the complete application router.
///
/// Route tree:
/// ```text
/// GET  /health                          ← public, no auth
/// ── protected (bearer_auth middleware) ──────────────────
/// GET  /devices
/// GET  /models
/// POST /models/{name}/ensure
/// GET  /speakers
/// POST /speakers
/// PUT  /speakers/{id}/embeddings
/// DEL  /speakers/{id}
/// POST /transcribe
/// POST /diarize
/// GET  /llm/config
/// PUT  /llm/config
/// GET  /sessions
/// GET  /sessions/{id}/utterances
/// POST /stream/start
/// WS   /stream/{token}
/// POST /stream/{token}/stop
/// POST /meeting/start
/// WS   /meeting/{token}
/// POST /meeting/{token}/stop
/// ```
pub fn build_router(state: Arc<AppState>) -> Router {
    // Public routes (no auth).
    let public = Router::new().route("/health", get(devices::health));

    // Protected routes — bearer_auth middleware applied to all of these.
    let protected = Router::new()
        .route("/devices", get(devices::list_devices))
        // Models
        .route("/models", get(models::list_models))
        .route("/models/{name}/ensure", post(models::ensure_model))
        // Speakers
        .route("/speakers", get(speakers::list_speakers))
        .route("/speakers", post(speakers::enroll_speaker))
        .route(
            "/speakers/{id}/embeddings",
            put(speakers::add_speaker_embedding),
        )
        .route("/speakers/{id}", delete(speakers::delete_speaker))
        // Transcribe
        .route("/transcribe", post(transcribe::transcribe))
        // Diarize
        .route("/diarize", post(diarize::diarize))
        // LLM config
        .route("/llm/config", get(llm::get_config))
        .route("/llm/config", put(llm::put_config))
        // Sessions (read-only history)
        .route("/sessions", get(sessions::list_sessions))
        .route("/sessions/{id}/utterances", get(sessions::get_utterances))
        // Live stream
        .route("/stream/start", post(stream::start_stream))
        .route("/stream/{token}", get(stream::ws_stream))
        .route("/stream/{token}/stop", post(stream::stop_stream))
        // Meeting mode
        .route("/meeting/start", post(meeting::start_meeting))
        .route("/meeting/{token}", get(meeting::ws_meeting))
        .route("/meeting/{token}/stop", post(meeting::stop_meeting))
        // Apply auth middleware only to protected routes.
        .layer(middleware::from_fn_with_state(
            Arc::clone(&state),
            bearer_auth,
        ));

    Router::new()
        .merge(public)
        .merge(protected)
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
