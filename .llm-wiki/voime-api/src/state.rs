//! Shared application state injected into every route handler via `State<Arc<AppState>>`.

use std::{collections::HashMap, path::PathBuf, sync::Arc};

use dashmap::DashMap;
use tokio::sync::{Mutex, Notify, RwLock};
use uuid::Uuid;

use voime::{
    speaker_store::SpeakerStore,
    transcribe::Transcriber,
    types::{VoiceConfig, WhisperModel},
};
use voime_llm::types::ProviderConfig;

use crate::types::ApiUtterance;

// ── ModelPool ─────────────────────────────────────────────────────────────────

/// Pre-loaded Whisper transcribers.  Loaded once at startup; immutable at runtime.
///
/// Keyed by `WhisperModel` so each model file is opened exactly once, regardless
/// of how many concurrent streams request it.
pub struct ModelPool {
    transcribers: HashMap<WhisperModel, Arc<dyn Transcriber>>,
    default_model: WhisperModel,
}

impl ModelPool {
    pub fn new(
        transcribers: HashMap<WhisperModel, Arc<dyn Transcriber>>,
        default_model: WhisperModel,
    ) -> Self {
        Self {
            transcribers,
            default_model,
        }
    }

    /// Return the transcriber for `model`, or the default if `None`.
    /// Returns `None` only when the requested model was not pre-loaded.
    pub fn get(&self, model: Option<WhisperModel>) -> Option<Arc<dyn Transcriber>> {
        let key = model.unwrap_or(self.default_model);
        self.transcribers.get(&key).cloned()
    }

    pub fn default_model(&self) -> WhisperModel {
        self.default_model
    }

    /// Names of every pre-loaded model (for the `/models` list endpoint).
    pub fn loaded_models(&self) -> Vec<WhisperModel> {
        let mut v: Vec<_> = self.transcribers.keys().copied().collect();
        v.sort_by_key(|m| format!("{m:?}"));
        v
    }
}

// ── Live session handle ────────────────────────────────────────────────────────

/// Shared handle for an active live-stream or meeting WebSocket session.
///
/// Created by `POST /stream/start` (or `/meeting/start`), handed off to the WS
/// handler, and consulted by `POST /stream/{token}/stop`.
pub struct LiveSessionHandle {
    /// Original request parameters.
    pub config: crate::types::StreamConfig,
    /// Utterances accumulated by the WS processing thread; grown on each segment.
    pub utterances: Arc<Mutex<Vec<ApiUtterance>>>,
    /// Signal the WS task to stop gracefully.
    pub stop: Arc<Notify>,
    /// Fired by the WS task when it has finished (stop endpoint awaits this).
    pub finished: Arc<Notify>,
}

impl LiveSessionHandle {
    pub fn new(config: crate::types::StreamConfig) -> Self {
        Self {
            config,
            utterances: Arc::new(Mutex::new(Vec::new())),
            stop: Arc::new(Notify::new()),
            finished: Arc::new(Notify::new()),
        }
    }
}

// ── AppState ──────────────────────────────────────────────────────────────────

/// All long-lived server state.  Wrapped in `Arc` and cloned into every handler.
pub struct AppState {
    /// Optional bearer token (`None` = no-auth mode).
    pub api_token: Option<String>,

    /// Pre-loaded Whisper transcribers.
    pub model_pool: Arc<ModelPool>,

    /// Speaker enrollment store (filesystem JSON, guarded for concurrent writes).
    pub speaker_store: Arc<Mutex<SpeakerStore>>,

    /// Current LLM provider config — hot-swappable via `PUT /llm/config`.
    pub llm_config: Arc<RwLock<Option<ProviderConfig>>>,

    /// Active WebSocket sessions: token → handle.
    pub live_sessions: Arc<DashMap<Uuid, LiveSessionHandle>>,

    /// Resolved voice configuration (paths, VAD settings, etc.).
    pub voice_config: Arc<VoiceConfig>,

    /// Path to the SQLite database used by the read-only session endpoints.
    pub db_path: PathBuf,

    /// Path to the speaker embedding ONNX model (e.g. speakernet).
    /// `None` when the model file was not found at startup — speaker
    /// enrollment and real-time identification will return 503.
    pub embedding_model_path: Option<PathBuf>,

    /// Path to the pyannote segmentation ONNX model for batch diarization.
    /// `None` when the model file was not found at startup — POST /diarize returns 503.
    pub segmentation_model_path: Option<PathBuf>,

    /// Path to the eres2net batch speaker embedding ONNX model.
    /// `None` when the model file was not found at startup — POST /diarize returns 503.
    pub batch_embedding_model_path: Option<PathBuf>,
}
