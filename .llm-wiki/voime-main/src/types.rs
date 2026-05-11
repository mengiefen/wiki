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

/// Runtime configuration resolved from defaults + env vars.
#[derive(Debug, Clone)]
pub struct VoiceConfig {
    /// Directory for downloaded model files.
    /// Default: ~/.local/share/cdd-desk/voice-models
    pub models_dir: PathBuf,
    /// Directory for speaker profile JSON files.
    /// Default: ~/.config/cdd-desk/speakers
    pub speakers_dir: PathBuf,
    /// Whisper GGML model variant.
    pub whisper_model: WhisperModel,
    /// Transcription language passed to Whisper.
    /// Default: `Language::English`
    pub language: Language,
    /// Expected speaker count; -1 = auto-detect.
    pub num_speakers: i32,
    /// Cosine similarity threshold for speaker identification (0..1).
    pub diarization_threshold: f32,
    /// Milliseconds of silence after speech to stop recording.
    pub vad_silence_ms: u64,
    /// Maximum recording duration in seconds.
    pub max_duration_secs: u64,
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
            "en"   => Some(Self::English),
            "nl"   => Some(Self::Dutch),
            "es"   => Some(Self::Spanish),
            "auto" => Some(Self::Auto),
            _      => None,
        }
    }

    /// ISO 639-1 code to pass to `whisper_rs` `set_language()`.
    /// Returns `None` for `Auto` (Whisper will auto-detect).
    pub fn to_whisper_code(self) -> Option<&'static str> {
        match self {
            Self::English => Some("en"),
            Self::Dutch   => Some("nl"),
            Self::Spanish => Some("es"),
            Self::Auto    => None,
        }
    }

    /// Human-readable name shown in the wizard and CLI help.
    pub fn display_name(self) -> &'static str {
        match self {
            Self::English => "English",
            Self::Dutch   => "Dutch",
            Self::Spanish => "Spanish",
            Self::Auto    => "Auto-detect",
        }
    }

    /// `true` when the language cannot be handled by the English-only `.en`
    /// Whisper models — i.e. any variant that is not `English`.
    pub fn requires_multilingual_model(self) -> bool {
        !matches!(self, Self::English)
    }
}

// ── WhisperModel ──────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum WhisperModel {
    // ── English-only (smaller, more accurate for EN) ──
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
            "tiny.en"  => Some(Self::TinyEn),
            "base.en"  => Some(Self::BaseEn),
            "small.en" => Some(Self::SmallEn),
            "tiny"     => Some(Self::Tiny),
            "base"     => Some(Self::Base),
            "small"    => Some(Self::Small),
            _          => None,
        }
    }

    pub fn file_name(&self) -> &'static str {
        match self {
            Self::TinyEn  => "ggml-tiny.en.bin",
            Self::BaseEn  => "ggml-base.en.bin",
            Self::SmallEn => "ggml-small.en.bin",
            Self::Tiny    => "ggml-tiny.bin",
            Self::Base    => "ggml-base.bin",
            Self::Small   => "ggml-small.bin",
        }
    }

    pub fn download_url(&self) -> &'static str {
        match self {
            Self::TinyEn =>
                "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin",
            Self::BaseEn =>
                "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin",
            Self::SmallEn =>
                "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin",
            Self::Tiny =>
                "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin",
            Self::Base =>
                "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
            Self::Small =>
                "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin",
        }
    }

    pub fn expected_min_bytes(&self) -> u64 {
        match self {
            Self::TinyEn  | Self::Tiny  => 70_000_000,
            Self::BaseEn  | Self::Base  => 140_000_000,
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
            Self::TinyEn  => Self::Tiny,
            Self::BaseEn  => Self::Base,
            Self::SmallEn => Self::Small,
            other         => other,
        }
    }
}

impl VoiceConfig {
    pub fn default_with_model(whisper_model: WhisperModel) -> Self {
        let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
        Self {
            models_dir: home.join(".local/share/cdd-desk/voice-models"),
            speakers_dir: home.join(".config/cdd-desk/speakers"),
            whisper_model,
            language: Language::English,
            num_speakers: -1,
            diarization_threshold: 0.5,
            vad_silence_ms: 1500,
            max_duration_secs: 30,
        }
    }

    pub fn default_with_model_and_language(whisper_model: WhisperModel, language: Language) -> Self {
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
