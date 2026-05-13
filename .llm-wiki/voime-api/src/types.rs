//! Shared API-level types used by multiple route modules.

use serde::{Deserialize, Serialize};
use voime::types::WhisperModel;

// ── Utterance ─────────────────────────────────────────────────────────────────

/// A single transcribed utterance returned by stream, meeting, and transcribe
/// endpoints.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiUtterance {
    pub raw_text: String,
    pub polished_text: Option<String>,
    pub speaker: Option<String>,
    pub translation_text: Option<String>,
    pub start_ms: u64,
    pub end_ms: u64,
    pub confidence: f32,
}

// ── WebSocket events ──────────────────────────────────────────────────────────

/// Events pushed by the server over a live WebSocket stream.
///
/// Serialised with `"type"` as a tag so clients can switch on it:
/// ```json
/// {"type":"utterance","raw_text":"hello","start_ms":0,"end_ms":1200,...}
/// ```
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum StreamEvent {
    /// VAD detected the start of a speech segment — client can show a mic indicator.
    Recording,
    /// Speech segment sent to Whisper — transcription in progress.
    Transcribing,
    /// Transcription complete for one utterance.
    Utterance(ApiUtterance),
    /// Stream ended — final list of all utterances in this session.
    Done { utterances: Vec<ApiUtterance> },
    /// Non-fatal error during transcription (stream continues).
    Error { message: String },
}

// ── Stream config ─────────────────────────────────────────────────────────────

/// Parameters chosen when starting a live stream or meeting session.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StreamConfig {
    /// Which model to use (must be in the pool).  Defaults to server default.
    pub model: Option<String>,
    /// Milliseconds of trailing silence that trigger a segment end (default 2000).
    pub silence_ms: Option<u64>,
    /// Maximum recording duration in seconds before forced segment cut (default 60).
    pub max_secs: Option<u64>,
}

impl StreamConfig {
    /// Resolve the model string to a `WhisperModel`, falling back to `default`.
    pub fn resolve_model(&self, default: WhisperModel) -> Result<WhisperModel, String> {
        match &self.model {
            None => Ok(default),
            Some(s) => WhisperModel::from_str(s).ok_or_else(|| format!("unknown model '{s}'")),
        }
    }
    pub fn silence_ms(&self) -> u64 {
        self.silence_ms.unwrap_or(2000)
    }
    pub fn max_secs(&self) -> u64 {
        self.max_secs.unwrap_or(60)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use voime::types::WhisperModel;

    fn cfg(model: Option<&str>) -> StreamConfig {
        StreamConfig {
            model: model.map(Into::into),
            silence_ms: None,
            max_secs: None,
        }
    }

    #[test]
    fn resolve_none_returns_default() {
        assert_eq!(
            cfg(None).resolve_model(WhisperModel::TinyEn).unwrap(),
            WhisperModel::TinyEn,
        );
    }

    #[test]
    fn resolve_valid_name_returns_model() {
        assert_eq!(
            cfg(Some("base.en"))
                .resolve_model(WhisperModel::TinyEn)
                .unwrap(),
            WhisperModel::BaseEn,
        );
    }

    #[test]
    fn resolve_unknown_name_returns_error() {
        assert!(cfg(Some("not-a-model"))
            .resolve_model(WhisperModel::TinyEn)
            .is_err());
    }

    #[test]
    fn silence_ms_defaults_to_2000() {
        assert_eq!(cfg(None).silence_ms(), 2000);
    }

    #[test]
    fn silence_ms_honours_explicit_value() {
        let c = StreamConfig {
            model: None,
            silence_ms: Some(500),
            max_secs: None,
        };
        assert_eq!(c.silence_ms(), 500);
    }

    #[test]
    fn max_secs_defaults_to_60() {
        assert_eq!(cfg(None).max_secs(), 60);
    }

    #[test]
    fn max_secs_honours_explicit_value() {
        let c = StreamConfig {
            model: None,
            silence_ms: None,
            max_secs: Some(120),
        };
        assert_eq!(c.max_secs(), 120);
    }
}
