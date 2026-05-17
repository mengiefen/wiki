use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

// ── Persistent app config (~/.config/voime/voime.json) ────────────────────────

/// User-level settings loaded from `~/.config/voime/voime.json`.
/// All fields are optional — missing keys fall back to the defaults below.
/// CLI flags always override these values.
///
/// Example file:
/// ```json
/// {
///   "inject": true,
///   "inject_delay_ms": 800,
///   "inject_suffix": " ",
///   "llm": {
///     "base_url": "http://127.0.0.1:8080/v1",
///     "model": "unsloth/gemma-4-E2B-it-GGUF:Q4_K_M",
///     "api_key": "no-key",
///     "timeout_secs": 30,
///     "temperature": 0.1,
///     "enable_thinking": false
///   }
/// }
/// ```
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppConfig {
    /// Enable cursor injection by default.
    pub inject: Option<bool>,
    /// Milliseconds to wait before pasting (default 500).
    pub inject_delay_ms: Option<u64>,
    /// String appended after each injected transcript (default " ").
    pub inject_suffix: Option<String>,
    /// Transcription language code: "en" | "nl" | "es" | "auto".
    /// Defaults to "en" if absent.
    pub language: Option<String>,
    /// LLM provider settings — same fields as the standalone llm.json.
    /// When present, replaces the need for a separate llm.json file.
    pub llm: Option<LlmSection>,
}

/// LLM section inside voime.json — mirrors the standalone llm.json format.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmSection {
    pub base_url: String,
    pub model: String,
    pub api_key: Option<String>,
    pub timeout_secs: Option<u64>,
    pub temperature: Option<f32>,
    pub enable_thinking: Option<bool>,
}

impl AppConfig {
    /// Load from `~/.config/voime/voime.json`. Returns `Default` if absent.
    pub fn load() -> Self {
        let path = dirs::config_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("voime")
            .join("voime.json");
        if let Ok(raw) = std::fs::read_to_string(&path) {
            serde_json::from_str(&raw).unwrap_or_default()
        } else {
            Self::default()
        }
    }
}

/// Per-segment transcription result with optional speaker label.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceSegment {
    pub text: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub speaker: Option<String>,
    pub confidence: f32,
}

/// Full result from a single capture-and-transcribe session.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceInputResult {
    pub transcript: String,
    pub speaker: Option<String>,
    pub confidence: f32,
    pub duration_ms: u64,
    pub segments: Vec<VoiceSegment>,
}

/// Enrolled speaker profile stored on disk.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpeakerProfile {
    pub id: String,
    pub name: String,
    /// Each entry is a feature vector extracted from one enrollment recording.
    pub embeddings: Vec<Vec<f32>>,
    pub enrolled_at: DateTime<Utc>,
    pub sample_count: usize,
}

/// Configuration for the speaker diarization subsystem.
#[derive(Debug, Clone)]
pub struct DiarizeConfig {
    /// Path to the pyannote segmentation ONNX model.
    /// e.g. `models_dir/sherpa-onnx-pyannote-segmentation-3-0/model.onnx`
    pub segmentation_model: PathBuf,

    /// Path to the speaker embedding ONNX model used by offline batch diarization.
    /// e.g. `models_dir/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx`
    pub batch_embedding_model: PathBuf,

    /// Expected number of speakers.  `-1` = auto-detect via clustering threshold.
    pub num_speakers: i32,

    /// Clustering threshold used when `num_speakers == -1` (default `0.5`).
    pub cluster_threshold: f32,

    /// Minimum speech segment duration in seconds (default `0.3`).
    pub min_duration_on: f32,

    /// Minimum silence duration in seconds (default `0.5`).
    pub min_duration_off: f32,

    /// Cosine similarity threshold for matching against enrolled speakers (default `0.72`).
    pub id_threshold: f32,

    /// Automatically enrol unknown voices as new anonymous speakers (default `false`).
    pub auto_enroll: bool,
}

impl Default for DiarizeConfig {
    fn default() -> Self {
        Self {
            segmentation_model: PathBuf::new(),
            batch_embedding_model: PathBuf::new(),
            num_speakers: -1,
            cluster_threshold: 0.5,
            min_duration_on: 0.3,
            min_duration_off: 0.5,
            id_threshold: 0.72,
            auto_enroll: false,
        }
    }
}

/// Runtime configuration resolved from defaults + env vars.
#[derive(Debug, Clone)]
pub struct VoiceConfig {
    pub models_dir: PathBuf,
    pub speakers_dir: PathBuf,
    pub whisper_model: WhisperModel,
    pub language: Language,
    pub vad_silence_ms: u64,
    pub max_duration_secs: u64,
    /// Path to the speaker embedding ONNX model used for real-time identification.
    /// e.g. `models_dir/nemo_en_speakerverification_speakernet.onnx`
    pub embedding_model: PathBuf,
    /// Diarization sub-config.
    pub diarize: DiarizeConfig,
}

// ── Language ──────────────────────────────────────────────────────────────────

/// Transcription language passed to Whisper.
///
/// `Auto` lets Whisper detect the language automatically (requires a multilingual
/// model).  All non-English variants require a multilingual model file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Language {
    #[default]
    English,
    Dutch,
    Spanish,
    Auto,
}

impl Language {
    /// Parse a lowercase BCP-47 code or `"auto"`.
    /// Returns `None` for unrecognised codes.
    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "en" => Some(Self::English),
            "nl" => Some(Self::Dutch),
            "es" => Some(Self::Spanish),
            "auto" => Some(Self::Auto),
            _ => None,
        }
    }

    /// ISO 639-1 code to pass to `whisper_rs` `set_language()`.
    /// Returns `None` for `Auto` (Whisper will auto-detect).
    pub fn to_whisper_code(self) -> Option<&'static str> {
        match self {
            Self::English => Some("en"),
            Self::Dutch => Some("nl"),
            Self::Spanish => Some("es"),
            Self::Auto => None,
        }
    }

    /// Human-readable name shown in the wizard and CLI help.
    pub fn display_name(self) -> &'static str {
        match self {
            Self::English => "English",
            Self::Dutch => "Dutch",
            Self::Spanish => "Spanish",
            Self::Auto => "Auto-detect",
        }
    }

    /// `true` when the language cannot be handled by the English-only `.en`
    /// Whisper models — i.e. any variant that is not `English`.
    pub fn requires_multilingual_model(self) -> bool {
        !matches!(self, Self::English)
    }
}

// ── WhisperModel ──────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum WhisperModel {
    // ── English-only (smaller, more accurate for EN) ──
    #[default]
    TinyEn,
    BaseEn,
    SmallEn,
    // ── Multilingual (required for Dutch, Spanish, Auto) ──
    Tiny,
    Base,
    Small,
}

impl WhisperModel {
    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "tiny.en" => Some(Self::TinyEn),
            "base.en" => Some(Self::BaseEn),
            "small.en" => Some(Self::SmallEn),
            "tiny" => Some(Self::Tiny),
            "base" => Some(Self::Base),
            "small" => Some(Self::Small),
            _ => None,
        }
    }

    pub fn file_name(&self) -> &'static str {
        match self {
            Self::TinyEn => "ggml-tiny.en.bin",
            Self::BaseEn => "ggml-base.en.bin",
            Self::SmallEn => "ggml-small.en.bin",
            Self::Tiny => "ggml-tiny.bin",
            Self::Base => "ggml-base.bin",
            Self::Small => "ggml-small.bin",
        }
    }

    pub fn download_url(&self) -> &'static str {
        match self {
            Self::TinyEn => {
                "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin"
            }
            Self::BaseEn => {
                "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin"
            }
            Self::SmallEn => {
                "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin"
            }
            Self::Tiny => "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin",
            Self::Base => "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
            Self::Small => {
                "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin"
            }
        }
    }

    pub fn expected_min_bytes(&self) -> u64 {
        match self {
            Self::TinyEn | Self::Tiny => 70_000_000,
            Self::BaseEn | Self::Base => 140_000_000,
            Self::SmallEn | Self::Small => 460_000_000,
        }
    }

    /// Returns `true` for the English-only `.en` model variants.
    pub fn is_english_only(self) -> bool {
        matches!(self, Self::TinyEn | Self::BaseEn | Self::SmallEn)
    }

    /// Map any `.en` variant to its multilingual counterpart.
    /// Multilingual variants return themselves unchanged.
    pub fn as_multilingual(self) -> Self {
        match self {
            Self::TinyEn => Self::Tiny,
            Self::BaseEn => Self::Base,
            Self::SmallEn => Self::Small,
            other => other,
        }
    }
}

impl VoiceConfig {
    pub fn default_with_model(whisper_model: WhisperModel) -> Self {
        let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
        let models_dir = home.join(".local/share/cdd-desk/voice-models");
        Self::default_with_models_dir_and_model(models_dir, whisper_model)
    }

    pub fn default_with_models_dir(models_dir: std::path::PathBuf) -> Self {
        Self::default_with_models_dir_and_model(models_dir, WhisperModel::default())
    }

    pub fn default_with_models_dir_and_model(models_dir: std::path::PathBuf, whisper_model: WhisperModel) -> Self {
        let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
        let diarize = DiarizeConfig {
            segmentation_model: models_dir.join("sherpa-onnx-pyannote-segmentation-3-0/model.onnx"),
            batch_embedding_model: models_dir
                .join("3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx"),
            ..Default::default()
        };
        Self {
            embedding_model: models_dir.join("nemo_en_speakerverification_speakernet.onnx"),
            speakers_dir: home.join(".config/cdd-desk/speakers"),
            whisper_model,
            language: Language::English,
            vad_silence_ms: 1500,
            max_duration_secs: 30,
            diarize,
            models_dir,
        }
    }

    pub fn default_with_model_and_language(
        whisper_model: WhisperModel,
        language: Language,
    ) -> Self {
        Self {
            language,
            ..Self::default_with_model(whisper_model)
        }
    }

    pub fn whisper_model_path(&self) -> PathBuf {
        self.models_dir.join(self.whisper_model.file_name())
    }

    pub fn silero_vad_path(&self) -> PathBuf {
        self.models_dir.join("silero_vad.onnx")
    }
}

impl Default for VoiceConfig {
    fn default() -> Self {
        Self::default_with_model(WhisperModel::default())
    }
}

/// Output format for the CLI.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OutputFormat {
    Text,
    Json,
}

impl OutputFormat {
    pub fn from_str(s: &str) -> Self {
        if s == "json" {
            Self::Json
        } else {
            Self::Text
        }
    }
}
