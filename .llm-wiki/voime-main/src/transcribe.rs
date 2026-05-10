use anyhow::Result;
#[cfg(not(test))]
use crate::types::Language;

/// A single time-aligned text segment returned by the STT engine.
#[derive(Debug, Clone)]
pub struct RawSegment {
    pub text: String,
    pub start_ms: u64,
    pub end_ms: u64,
    /// Speech confidence: `1.0 - no_speech_probability` (0.0 if unknown).
    pub confidence: f32,
}

/// Input to the transcriber: mono f32 PCM samples.
#[derive(Debug, Clone)]
pub struct TranscribeRequest {
    pub samples: Vec<f32>,
    pub sample_rate: u32,
}

impl TranscribeRequest {
    pub fn from_pcm(samples: Vec<f32>, sample_rate: u32) -> Self {
        Self {
            samples,
            sample_rate,
        }
    }
}

/// Output from the transcriber.
#[derive(Debug, Clone)]
pub struct TranscribeResponse {
    pub segments: Vec<RawSegment>,
    pub duration_ms: u64,
}

impl TranscribeResponse {
    /// Merge all segment texts into a single space-separated string.
    pub fn full_text(&self) -> String {
        merge_segment_text(&self.segments)
    }
}

/// Port: implemented by `WhisperTranscriber` in production and a mock in tests.
pub trait Transcriber: Send + Sync {
    fn transcribe(&self, req: &TranscribeRequest) -> Result<TranscribeResponse>;
}

/// Merge a slice of `RawSegment`s into a single string.
/// Whitespace-only segments are skipped; remaining texts are space-joined.
pub fn merge_segment_text(segments: &[RawSegment]) -> String {
    segments
        .iter()
        .map(|s| s.text.trim())
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

// ── Production Whisper implementation (compiled out during tests) ──────────

/// Wraps `whisper_rs::WhisperContext` and implements the `Transcriber` port.
///
/// Constructed only when a model file is present on disk.
/// The `#[cfg(not(test))]` guard keeps unit tests from requiring the model.
#[cfg(not(test))]
pub struct WhisperTranscriber {
    ctx:      whisper_rs::WhisperContext,
    language: Language,
}

#[cfg(not(test))]
impl WhisperTranscriber {
    /// Load the whisper model from `model_path`, defaulting to English.
    pub fn new(model_path: &std::path::Path) -> Result<Self> {
        Self::new_with_language(model_path, Language::English)
    }

    /// Load the whisper model with an explicit transcription language.
    pub fn new_with_language(model_path: &std::path::Path, language: Language) -> Result<Self> {
        let params = whisper_rs::WhisperContextParameters::default();
        let ctx = whisper_rs::WhisperContext::new_with_params(
            model_path
                .to_str()
                .ok_or_else(|| anyhow::anyhow!("invalid model path"))?,
            params,
        )
        .map_err(|e| anyhow::anyhow!("failed to load whisper model: {e:?}"))?;
        Ok(Self { ctx, language })
    }
}

#[cfg(not(test))]
impl Transcriber for WhisperTranscriber {
    fn transcribe(&self, req: &TranscribeRequest) -> Result<TranscribeResponse> {
        use whisper_rs::FullParams;

        let mut state = self
            .ctx
            .create_state()
            .map_err(|e| anyhow::anyhow!("whisper create_state: {e:?}"))?;

        let mut params = FullParams::new(whisper_rs::SamplingStrategy::Greedy { best_of: 1 });
        params.set_language(self.language.to_whisper_code());
        params.set_print_progress(false);
        params.set_print_realtime(false);

        // whisper-rs requires 16 kHz mono f32
        state
            .full(params, &req.samples)
            .map_err(|e| anyhow::anyhow!("whisper full: {e:?}"))?;

        // whisper-rs 0.16: use state.get_segment(i) -> Option<WhisperSegment>
        let n = state.full_n_segments();
        let mut segments = Vec::with_capacity(n as usize);
        for i in 0..n {
            if let Some(seg) = state.get_segment(i) {
                let text = seg.to_str().map(|s| s.to_string()).unwrap_or_default();
                // whisper timestamps are in centiseconds
                let start_ms = (seg.start_timestamp() * 10) as u64;
                let end_ms = (seg.end_timestamp() * 10) as u64;
                // confidence = 1 - no_speech_probability (clamped to [0,1])
                let confidence = (1.0_f32 - seg.no_speech_probability()).clamp(0.0, 1.0);
                segments.push(RawSegment {
                    text,
                    start_ms,
                    end_ms,
                    confidence,
                });
            }
        }

        let duration_ms = segments.last().map(|s| s.end_ms).unwrap_or(0);
        Ok(TranscribeResponse {
            segments,
            duration_ms,
        })
    }
}
