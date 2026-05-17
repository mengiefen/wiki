//! Integration tests for `voime-api`.
//!
//! These tests build a complete `axum::Router` using the real route handlers
//! but with a minimal `AppState`:
//!   - No auth token (no-auth mode) — all protected routes pass through.
//!   - Empty `ModelPool` — `/stream/start` will 400 (no model available).
//!   - `ModelPool` with `MockTranscriber` for stream lifecycle tests.
//!   - In-memory `SpeakerStore` backed by a temp directory.
//!   - No LLM config.
//!   - Tempdir `db_path` (session routes are not exercised here).
//!
//! Requests are dispatched with `tower::ServiceExt::oneshot` so no real TCP
//! listener is required.

use std::{collections::HashMap, sync::Arc};

use axum::http::{header, Method, Request, StatusCode};
use dashmap::DashMap;
use http_body_util::BodyExt;
use tokio::sync::{Mutex, RwLock};
use tower::ServiceExt;

use voime::{
    speaker_store::SpeakerStore,
    transcribe::{TranscribeRequest, TranscribeResponse, Transcriber},
    types::{VoiceConfig, WhisperModel},
};
use voime_api::{
    routes,
    state::{AppState, ModelPool},
};

// ── Helpers ───────────────────────────────────────────────────────────────────

/// Test double: returns empty transcription without loading any model file.
struct MockTranscriber;

impl Transcriber for MockTranscriber {
    fn transcribe(&self, _req: &TranscribeRequest) -> anyhow::Result<TranscribeResponse> {
        Ok(TranscribeResponse {
            segments: vec![],
            duration_ms: 0,
        })
    }
}

/// Build a minimal `AppState` backed by a temp directory.
/// The returned `TempDir` must be kept alive for the duration of the test.
fn make_state(api_token: Option<&str>) -> (Arc<AppState>, tempfile::TempDir) {
    let tmp = tempfile::tempdir().expect("tempdir");

    let state = Arc::new(AppState {
        api_token: api_token.map(ToString::to_string),
        model_pool: Arc::new(ModelPool::new(HashMap::new(), WhisperModel::TinyEn)),
        speaker_store: Arc::new(Mutex::new(SpeakerStore::new(tmp.path()))),
        llm_config: Arc::new(RwLock::new(None)),
        live_sessions: Arc::new(DashMap::new()),
        voice_config: Arc::new(VoiceConfig::default_with_model(WhisperModel::TinyEn)),
        db_path: tmp.path().join("test.db"),
        embedding_model_path: None,
        segmentation_model_path: None,
        batch_embedding_model_path: None,
    });

    (state, tmp)
}

/// Build an `AppState` with a `MockTranscriber` pre-loaded for `WhisperModel::TinyEn`.
fn make_state_with_model(api_token: Option<&str>) -> (Arc<AppState>, tempfile::TempDir) {
    let tmp = tempfile::tempdir().expect("tempdir");

    let mut pool_map: HashMap<WhisperModel, Arc<dyn Transcriber>> = HashMap::new();
    pool_map.insert(WhisperModel::TinyEn, Arc::new(MockTranscriber));

    let state = Arc::new(AppState {
        api_token: api_token.map(ToString::to_string),
        model_pool: Arc::new(ModelPool::new(pool_map, WhisperModel::TinyEn)),
        speaker_store: Arc::new(Mutex::new(SpeakerStore::new(tmp.path()))),
        llm_config: Arc::new(RwLock::new(None)),
        live_sessions: Arc::new(DashMap::new()),
        voice_config: Arc::new(VoiceConfig::default_with_model(WhisperModel::TinyEn)),
        db_path: tmp.path().join("test.db"),
        embedding_model_path: None,
        segmentation_model_path: None,
        batch_embedding_model_path: None,
    });

    (state, tmp)
}

/// Collect the full body bytes of an axum response.
async fn body_bytes(resp: axum::response::Response) -> Vec<u8> {
    resp.into_body()
        .collect()
        .await
        .expect("collect body")
        .to_bytes()
        .to_vec()
}

// ── GET /health ───────────────────────────────────────────────────────────────

#[tokio::test]
async fn health_is_200_without_auth() {
    let (state, _tmp) = make_state(Some("secret"));
    let app = routes::build_router(state);

    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/health")
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::OK);
    let body = body_bytes(resp).await;
    let body_str = std::str::from_utf8(&body).unwrap();
    assert!(body_str.contains("ok"));
}

// ── Auth middleware ───────────────────────────────────────────────────────────

#[tokio::test]
async fn missing_auth_header_returns_401() {
    let (state, _tmp) = make_state(Some("secret"));
    let app = routes::build_router(state);

    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/llm/config")
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn wrong_token_returns_401() {
    let (state, _tmp) = make_state(Some("secret"));
    let app = routes::build_router(state);

    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/llm/config")
                .header(header::AUTHORIZATION, "Bearer wrong")
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn correct_token_passes_auth() {
    let (state, _tmp) = make_state(Some("secret"));
    let app = routes::build_router(state);

    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/llm/config")
                .header(header::AUTHORIZATION, "Bearer secret")
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn no_auth_mode_passes_all_requests() {
    let (state, _tmp) = make_state(None); // no token set
    let app = routes::build_router(state);

    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/llm/config")
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::OK);
}

// ── GET /llm/config ───────────────────────────────────────────────────────────

#[tokio::test]
async fn get_llm_config_returns_null_when_unset() {
    let (state, _tmp) = make_state(None);
    let app = routes::build_router(state);

    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/llm/config")
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::OK);
    let raw = body_bytes(resp).await;
    let body = std::str::from_utf8(&raw).unwrap();
    assert!(body.contains(r#""llm":null"#), "body was: {body}");
}

// ── PUT /llm/config round-trip ────────────────────────────────────────────────

#[tokio::test]
async fn put_llm_config_roundtrip() {
    let (state, _tmp) = make_state(None);
    let app = routes::build_router(Arc::clone(&state));

    let payload = serde_json::json!({
        "llm": {
            "base_url": "http://localhost:8080/v1",
            "model":    "gpt-4o-mini",
            "api_key":  "test-key"
        }
    });

    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::PUT)
                .uri("/llm/config")
                .header(header::CONTENT_TYPE, "application/json")
                .body(axum::body::Body::from(payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::OK);
    let raw = body_bytes(resp).await;
    let body = std::str::from_utf8(&raw).unwrap();
    assert!(body.contains("true"), "body was: {body}");

    // Verify the new config is readable.
    let cfg = state.llm_config.read().await;
    let cfg = cfg.as_ref().expect("config should be set");
    assert_eq!(cfg.model, "gpt-4o-mini");
    assert_eq!(cfg.base_url, "http://localhost:8080/v1");
}

// ── GET /speakers ─────────────────────────────────────────────────────────────

#[tokio::test]
async fn list_speakers_returns_empty_array() {
    let (state, _tmp) = make_state(None);
    let app = routes::build_router(state);

    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/speakers")
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::OK);
    let raw = body_bytes(resp).await;
    let body = std::str::from_utf8(&raw).unwrap();
    assert!(body.contains(r#""speakers":[]"#), "body was: {body}");
}

// ── DELETE /speakers/{unknown} ────────────────────────────────────────────────

#[tokio::test]
async fn delete_unknown_speaker_returns_404() {
    let (state, _tmp) = make_state(None);
    let app = routes::build_router(state);

    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::DELETE)
                .uri("/speakers/does-not-exist")
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

// ── POST /stream/start (empty pool) ───────────────────────────────────────────

#[tokio::test]
async fn stream_start_with_empty_pool_returns_400() {
    let (state, _tmp) = make_state(None);
    let app = routes::build_router(state);

    let payload = serde_json::json!({ "model": null, "silence_ms": null, "max_secs": null });

    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/stream/start")
                .header(header::CONTENT_TYPE, "application/json")
                .body(axum::body::Body::from(payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();

    // Empty pool → no model available → 400 Bad Request.
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

// ── POST /stream/start (with loaded model) ────────────────────────────────────

#[tokio::test]
async fn stream_start_with_loaded_model_returns_token() {
    let (state, _tmp) = make_state_with_model(None);
    let app = routes::build_router(state);

    let payload = serde_json::json!({ "model": null, "silence_ms": null, "max_secs": null });

    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/stream/start")
                .header(header::CONTENT_TYPE, "application/json")
                .body(axum::body::Body::from(payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::OK);
    let raw = body_bytes(resp).await;
    let body: serde_json::Value = serde_json::from_slice(&raw).unwrap();
    let token = body["token"]
        .as_str()
        .expect("token field must be a string");
    // Token must be a valid UUID.
    uuid::Uuid::parse_str(token).expect("token must be a UUID");
}

#[tokio::test]
async fn stream_start_unknown_model_returns_400() {
    let (state, _tmp) = make_state_with_model(None);
    let app = routes::build_router(state);

    let payload = serde_json::json!({ "model": "large-v3", "silence_ms": null, "max_secs": null });

    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/stream/start")
                .header(header::CONTENT_TYPE, "application/json")
                .body(axum::body::Body::from(payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

// ── WS /stream/{token} ────────────────────────────────────────────────────────

#[tokio::test]
async fn stream_ws_unknown_token_returns_404() {
    let (state, _tmp) = make_state_with_model(None);
    let app = routes::build_router(state);

    let fake_token = uuid::Uuid::new_v4();

    // Token check fires before WebSocketUpgrade extraction — plain GET is enough.
    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri(format!("/stream/{fake_token}"))
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

// ── POST /stream/{token}/stop ─────────────────────────────────────────────────

#[tokio::test]
async fn stream_stop_unknown_token_returns_404() {
    let (state, _tmp) = make_state_with_model(None);
    let app = routes::build_router(state);

    let fake_token = uuid::Uuid::new_v4();

    let resp = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri(format!("/stream/{fake_token}/stop"))
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn stream_stop_after_start_returns_utterances_array() {
    let (state, _tmp) = make_state_with_model(None);

    // Start session and grab token.
    let token = {
        let app = routes::build_router(Arc::clone(&state));
        let payload = serde_json::json!({ "model": null, "silence_ms": null, "max_secs": null });
        let resp = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/stream/start")
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(axum::body::Body::from(payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let raw = body_bytes(resp).await;
        let body: serde_json::Value = serde_json::from_slice(&raw).unwrap();
        body["token"].as_str().unwrap().to_string()
    };

    // Stop the session — no WS was connected so stop fires the notify immediately
    // after a 10 s timeout, but we can signal it directly by triggering stop on the handle.
    // Because no WS handler is running, `finished` is never notified; the stop endpoint
    // will time out and still return the (empty) buffer.
    let app2 = routes::build_router(Arc::clone(&state));
    let resp = app2
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri(format!("/stream/{token}/stop"))
                .body(axum::body::Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(resp.status(), StatusCode::OK);
    let raw = body_bytes(resp).await;
    let body: serde_json::Value = serde_json::from_slice(&raw).unwrap();
    assert!(
        body["utterances"].is_array(),
        "response must contain utterances array"
    );
}
