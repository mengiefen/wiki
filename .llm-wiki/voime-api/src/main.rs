//! `voime-api` — REST + WebSocket server exposing all voime features.
//!
//! # Usage
//! ```bash
//! voime-api --port 5050 --models tiny.en,base.en --default-model tiny.en
//! ```
//!
//! # Environment variables
//! | Variable            | Description                                      |
//! |---------------------|--------------------------------------------------|
//! | `VOIME_API_TOKEN`   | Bearer token for auth (unset = no-auth mode)    |
//! | `VOIME_LLM_BASE_URL`| LLM base URL at startup (optional)              |
//! | `VOIME_LLM_MODEL`   | LLM model name at startup (optional)            |
//! | `VOIME_LLM_API_KEY` | LLM API key (optional, default `no-key`)        |
//! | `RUST_LOG`          | Tracing filter (default `voime_api=info`)       |

use std::{collections::HashMap, net::SocketAddr, path::PathBuf, sync::Arc};

use clap::Parser;
use dashmap::DashMap;
use tokio::sync::{Mutex, RwLock};
use tracing::{error, info, warn};

use voime::{
    model_manager::ModelManager,
    session_store::default_db_path,
    speaker_store::SpeakerStore,
    transcribe::WhisperTranscriber,
    types::{DiarizeConfig, Language, VoiceConfig, WhisperModel},
};
use voime_llm::types::ProviderConfig;

use voime_api::{
    routes,
    state::{AppState, ModelPool},
};

// ── CLI ───────────────────────────────────────────────────────────────────────

/// voime-api — REST + WebSocket transcription server
#[derive(Parser, Debug)]
#[command(version, about)]
struct Args {
    /// Port to listen on.
    #[arg(long, default_value_t = 5050)]
    port: u16,

    /// Bind address.
    #[arg(long, default_value = "0.0.0.0")]
    bind: String,

    /// Comma-separated list of models to pre-load into the pool.
    /// Example: `tiny.en,base.en,small.en`
    #[arg(long, default_value = "tiny.en")]
    models: String,

    /// Default model served when a request does not specify one.
    /// Must be present in `--models`.
    #[arg(long, default_value = "tiny.en")]
    default_model: String,

    /// Directory where model files are stored (default: ~/.local/share/cdd-desk/voice-models).
    #[arg(long)]
    models_dir: Option<PathBuf>,

    /// Directory where speaker profiles are stored (default: ~/.config/cdd-desk/speakers).
    #[arg(long)]
    speakers_dir: Option<PathBuf>,

    /// Path to the speaker embedding ONNX model (e.g. nemo_en_speakerverification_speakernet.onnx).
    /// Defaults to `<models-dir>/nemo_en_speakerverification_speakernet.onnx`.
    /// Omit or leave missing to run without real-time speaker identification.
    #[arg(long)]
    embedding_model: Option<PathBuf>,

    /// Path to the pyannote segmentation ONNX model for batch diarization.
    /// Defaults to `<models-dir>/sherpa-onnx-pyannote-segmentation-3-0/model.onnx`.
    #[arg(long)]
    segmentation_model: Option<PathBuf>,

    /// Path to the eres2net batch speaker embedding ONNX model.
    /// Defaults to `<models-dir>/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx`.
    #[arg(long)]
    batch_embedding_model: Option<PathBuf>,

    /// Milliseconds of trailing silence that end a VAD segment.
    #[arg(long, default_value_t = 2000)]
    silence_ms: u64,

    /// Maximum recording duration per segment in seconds.
    #[arg(long, default_value_t = 60)]
    max_secs: u64,
}

// ── Entry point ───────────────────────────────────────────────────────────────

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "voime_api=info,tower_http=info".parse().unwrap()),
        )
        .init();

    if let Err(e) = run().await {
        error!("fatal: {e:#}");
        std::process::exit(1);
    }
}

async fn run() -> anyhow::Result<()> {
    let args = Args::parse();

    // ── Auth token ───────────────────────────────────────────────────────────
    let api_token = std::env::var("VOIME_API_TOKEN").ok();
    match &api_token {
        Some(_) => info!("Authentication enabled (Bearer token)"),
        None => warn!("VOIME_API_TOKEN is not set — running without authentication"),
    }

    // ── Voice config ─────────────────────────────────────────────────────────
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let models_dir = args
        .models_dir
        .unwrap_or_else(|| home.join(".local/share/cdd-desk/voice-models"));
    let speakers_dir = args
        .speakers_dir
        .unwrap_or_else(|| home.join(".config/cdd-desk/speakers"));

    // Resolve all three diarization model paths (explicit flag → default under models_dir).
    let speakernet_path = args
        .embedding_model
        .unwrap_or_else(|| models_dir.join("nemo_en_speakerverification_speakernet.onnx"));
    let segmentation_path = args
        .segmentation_model
        .unwrap_or_else(|| models_dir.join("sherpa-onnx-pyannote-segmentation-3-0/model.onnx"));
    let batch_embedding_path = args.batch_embedding_model.unwrap_or_else(|| {
        models_dir.join("3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx")
    });

    // Speakernet is optional — routes return 503 if missing.
    let embedding_model_path: Option<PathBuf> = if speakernet_path.exists() {
        info!("Speaker embedding model: {}", speakernet_path.display());
        Some(speakernet_path.clone())
    } else {
        warn!(
            "Speaker embedding model not found at {} — speaker identification disabled",
            speakernet_path.display()
        );
        None
    };

    // Segmentation model (pyannote) — batch diarization returns 503 if missing.
    let segmentation_model_path: Option<PathBuf> = if segmentation_path.exists() {
        info!("Segmentation model: {}", segmentation_path.display());
        Some(segmentation_path.clone())
    } else {
        warn!(
            "Segmentation model not found at {} — POST /diarize disabled",
            segmentation_path.display()
        );
        None
    };

    // Batch embedding model (eres2net) — batch diarization returns 503 if missing.
    let batch_embedding_model_path: Option<PathBuf> = if batch_embedding_path.exists() {
        info!("Batch embedding model: {}", batch_embedding_path.display());
        Some(batch_embedding_path.clone())
    } else {
        warn!(
            "Batch embedding model not found at {} — POST /diarize disabled",
            batch_embedding_path.display()
        );
        None
    };

    let voice_config = Arc::new(VoiceConfig {
        models_dir: models_dir.clone(),
        speakers_dir: speakers_dir.clone(),
        whisper_model: WhisperModel::TinyEn, // overridden per-request
        language: Language::English,
        vad_silence_ms: args.silence_ms,
        max_duration_secs: args.max_secs,
        embedding_model: speakernet_path,
        diarize: DiarizeConfig {
            segmentation_model: segmentation_path,
            batch_embedding_model: batch_embedding_path,
            ..DiarizeConfig::default()
        },
    });

    // ── Model pool ───────────────────────────────────────────────────────────
    let requested: Vec<&str> = args.models.split(',').map(str::trim).collect();
    let default_model = WhisperModel::from_str(args.default_model.trim())
        .ok_or_else(|| anyhow::anyhow!("unknown default model: {}", args.default_model))?;

    // Ensure models directory exists.
    std::fs::create_dir_all(&models_dir)?;

    info!("Loading model pool: {:?}", requested);
    let mut transcribers: HashMap<WhisperModel, Arc<dyn voime::transcribe::Transcriber>> =
        HashMap::new();

    for name in &requested {
        let model =
            WhisperModel::from_str(name).ok_or_else(|| anyhow::anyhow!("unknown model: {name}"))?;

        let model_path = models_dir.join(model.file_name());

        // Download the model if it's missing.
        if !model_path.exists() {
            info!("Model '{name}' not found — downloading…");
            let cfg = VoiceConfig {
                models_dir: models_dir.clone(),
                speakers_dir: speakers_dir.clone(),
                whisper_model: model,
                language: Language::English,
                vad_silence_ms: args.silence_ms,
                max_duration_secs: args.max_secs,
                embedding_model: models_dir.join("nemo_en_speakerverification_speakernet.onnx"),
                diarize: DiarizeConfig {
                    segmentation_model: models_dir
                        .join("sherpa-onnx-pyannote-segmentation-3-0/model.onnx"),
                    batch_embedding_model: models_dir
                        .join("3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx"),
                    ..DiarizeConfig::default()
                },
            };
            let mgr = ModelManager::new(cfg)?;
            mgr.ensure_whisper_model().await?;
            mgr.ensure_vad_model().await?;
        }

        let path_clone = model_path.clone();
        let t = tokio::task::spawn_blocking(move || WhisperTranscriber::new(&path_clone)).await??;

        info!("Loaded model '{name}'");
        transcribers.insert(
            model,
            Arc::new(t) as Arc<dyn voime::transcribe::Transcriber>,
        );
    }

    if !transcribers.contains_key(&default_model) {
        anyhow::bail!(
            "default model '{}' was not loaded — add it to --models",
            args.default_model
        );
    }

    let model_pool = Arc::new(ModelPool::new(transcribers, default_model));

    // ── LLM config (optional startup) ────────────────────────────────────────
    let llm_config = match ProviderConfig::from_env() {
        Ok(cfg) => {
            info!("LLM provider: {} ({})", cfg.model, cfg.base_url);
            Some(cfg)
        }
        Err(_) => {
            info!("No LLM config found — LLM endpoints disabled until PUT /llm/config");
            None
        }
    };

    // ── SQLite path ───────────────────────────────────────────────────────────
    let db_path = default_db_path()?;

    // ── Assemble state ────────────────────────────────────────────────────────
    let state = Arc::new(AppState {
        api_token,
        model_pool,
        speaker_store: Arc::new(Mutex::new(SpeakerStore::new(speakers_dir))),
        llm_config: Arc::new(RwLock::new(llm_config)),
        live_sessions: Arc::new(DashMap::new()),
        voice_config,
        db_path,
        embedding_model_path,
        segmentation_model_path,
        batch_embedding_model_path,
    });

    // ── Router + server ───────────────────────────────────────────────────────
    let app = routes::build_router(state);
    let addr: SocketAddr = format!("{}:{}", args.bind, args.port).parse()?;
    let listener = tokio::net::TcpListener::bind(addr).await?;

    info!("voime-api listening on http://{addr}");
    axum::serve(listener, app).await?;

    Ok(())
}
