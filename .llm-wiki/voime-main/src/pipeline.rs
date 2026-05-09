use anyhow::Result;
use serde::{Deserialize, Serialize};

use crate::{
    audio_capture::{AudioSource, CaptureError},
    diarize::{assign_speaker, extract_features},
    speaker_store::SpeakerStore,
    transcribe::{TranscribeRequest, Transcriber},
    types::{OutputFormat, VoiceSegment},
    vad::{SilenceGate, VadEvent, VadProcessor},
};

/// Configuration for a pipeline run.
#[derive(Debug, Clone)]
pub struct PipelineConfig {
    /// Maximum recording time in seconds.
    pub max_secs: u64,
    /// Silence duration in milliseconds before stopping.
    pub silence_ms: u64,
    /// Output format (`text` or `json`).
    pub output_format: OutputFormat,
}

/// Result produced by a completed pipeline run.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PipelineOutput {
    pub transcript: String,
    pub speaker: Option<String>,
    pub segments: Vec<VoiceSegment>,
    pub duration_ms: u64,
}

impl PipelineOutput {
    pub fn to_text(&self) -> String {
        self.transcript.clone()
    }

    pub fn to_json(&self) -> Result<String> {
        Ok(serde_json::to_string(self)?)
    }
}

/// Connects audio source → VAD → transcription into a single blocking call.
pub struct Pipeline {
    config: PipelineConfig,
    source: Box<dyn AudioSource>,
    vad: Box<dyn VadProcessor>,
    transcriber: Box<dyn Transcriber>,
    /// Optional speaker store for diarization. When `Some`, each utterance is
    /// identified and the speaker name is stamped onto all output segments.
    speaker_store: Option<SpeakerStore>,
    speaker_threshold: f32,
}

impl Pipeline {
    pub fn new(
        config: PipelineConfig,
        source: Box<dyn AudioSource>,
        vad: Box<dyn VadProcessor>,
        transcriber: Box<dyn Transcriber>,
    ) -> Self {
        Self {
            config,
            source,
            vad,
            transcriber,
            speaker_store: None,
            speaker_threshold: 0.72,
        }
    }

    /// Attach a speaker store for diarization. Speaker identification runs once
    /// per utterance using features extracted from the collected speech samples.
    pub fn with_speaker_store(mut self, store: SpeakerStore, threshold: f32) -> Self {
        self.speaker_store = Some(store);
        self.speaker_threshold = threshold;
        self
    }

    /// Run the capture → VAD → transcription pipeline.
    ///
    /// Collects speech windows (skipping silence), stops after `max_secs` or
    /// EndOfStream, then transcribes the accumulated samples.
    ///
    /// # Arguments
    /// * `sample_rate` — PCM sample rate (Hz) of the source.
    pub fn run(mut self, sample_rate: u32) -> Result<PipelineOutput> {
        let max_samples = self.config.max_secs * sample_rate as u64;
        let mut speech_samples: Vec<f32> = Vec::new();
        let mut all_samples: Vec<f32> = Vec::new();
        let mut total_samples: u64 = 0;
        // SilenceGate drives the early-stop: once we've seen speech and then
        // enough silence, stop collecting and transcribe.
        let mut gate = SilenceGate::new(self.config.silence_ms, sample_rate);
        let mut ever_spoke = false;

        loop {
            if total_samples >= max_samples {
                eprintln!("[cdd-voice] Max recording time reached");
                break;
            }

            let window = match self.source.next_window() {
                Ok(w) => w,
                Err(CaptureError::EndOfStream) => break,
                Err(e) => return Err(anyhow::anyhow!("{e}")),
            };

            all_samples.extend_from_slice(&window);
            total_samples += window.len() as u64;

            let vad_event = self.vad.process_window(&window);
            // Also run through SilenceGate so we get reliable stop timing.
            // Use RMS energy > 0.01 as the "is speech" signal for the gate.
            let rms: f32 = (window.iter().map(|s| s * s).sum::<f32>() / window.len() as f32).sqrt();
            let gate_event = gate.push_window(&window, 0.01);

            let is_speech =
                matches!(vad_event, VadEvent::Speech | VadEvent::SpeechStart) || rms > 0.01;

            if is_speech {
                ever_spoke = true;
                speech_samples.extend_from_slice(&window);
            }

            // Once we've captured speech, stop when the gate says silence is over.
            if ever_spoke && matches!(gate_event, VadEvent::SpeechEnd) {
                eprintln!("[cdd-voice] Silence detected — stopping");
                break;
            }
        }

        // VAD fallback: if Silero detected nothing, transcribe the whole
        // recording so the user always gets a result.
        let (samples_to_transcribe, used_fallback) = if speech_samples.is_empty() {
            if all_samples.is_empty() {
                return Ok(PipelineOutput {
                    transcript: String::new(),
                    speaker: None,
                    segments: vec![],
                    duration_ms: 0,
                });
            }
            (all_samples, true)
        } else {
            (speech_samples, false)
        };

        if used_fallback {
            eprintln!("[cdd-voice] VAD found no speech — transcribing full recording as fallback");
        }

        let duration_ms = (samples_to_transcribe.len() as u64 * 1000) / sample_rate as u64;

        // Identify speaker from the whole utterance before transcribing.
        let speaker: Option<String> = if let Some(store) = &self.speaker_store {
            let features = extract_features(&samples_to_transcribe);
            assign_speaker(&features, store, self.speaker_threshold).unwrap_or(None)
        } else {
            None
        };

        let req = TranscribeRequest::from_pcm(samples_to_transcribe, sample_rate);
        let resp = self.transcriber.transcribe(&req)?;

        let segments: Vec<VoiceSegment> = resp
            .segments
            .iter()
            .map(|s| VoiceSegment {
                text: s.text.clone(),
                start_ms: s.start_ms,
                end_ms: s.end_ms,
                speaker: speaker.clone(),
                confidence: s.confidence,
            })
            .collect();

        let transcript = resp.full_text();

        Ok(PipelineOutput {
            transcript,
            speaker,
            segments,
            duration_ms,
        })
    }
}
