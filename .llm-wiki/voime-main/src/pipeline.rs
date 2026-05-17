use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

use crate::{
    audio_capture::{AudioSource, CaptureError},
    offline_diarize::{merge_with_transcript, OfflineDiarizer},
    segment_diarize::SegmentDiarizer,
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
    /// Optional per-segment speaker diarizer (enrolled-speaker matching).
    diarizer: Option<SegmentDiarizer>,
    /// Optional offline (batch) diarizer model paths and config.
    /// When set, per-segment speaker labels are derived from clustering rather
    /// than single-speaker identity matching.
    offline_diarize: Option<(PathBuf, PathBuf, i32, f32)>,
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
            diarizer: None,
            offline_diarize: None,
        }
    }

    /// Attach a `SegmentDiarizer` for enrolled-speaker identification.
    pub fn with_diarizer(mut self, diarizer: SegmentDiarizer) -> Self {
        self.diarizer = Some(diarizer);
        self
    }

    /// Attach offline (batch) diarization model paths for per-segment speaker clustering.
    ///
    /// When set, the pipeline runs `OfflineDiarizer` after transcription and stamps
    /// each `VoiceSegment` with its cluster-derived speaker label.
    pub fn with_offline_diarizer(
        mut self,
        segmentation_model: PathBuf,
        embedding_model: PathBuf,
        num_speakers: i32,
        cluster_threshold: f32,
    ) -> Self {
        self.offline_diarize = Some((
            segmentation_model,
            embedding_model,
            num_speakers,
            cluster_threshold,
        ));
        self
    }

    /// Run the capture → VAD → transcription pipeline.
    ///
    /// Collects speech windows (skipping silence), stops after `max_secs` or
    /// `EndOfStream`, then transcribes the accumulated samples.
    ///
    /// Speaker identification runs once per utterance on the full speech buffer.
    ///
    /// # Arguments
    /// * `sample_rate` — PCM sample rate (Hz) of the source.
    pub fn run(mut self, sample_rate: u32) -> Result<PipelineOutput> {
        let max_samples = self.config.max_secs * sample_rate as u64;
        let mut speech_samples: Vec<f32> = Vec::new();
        let mut all_samples: Vec<f32> = Vec::new();
        let mut total_samples: u64 = 0;
        let mut gate = SilenceGate::new(self.config.silence_ms, sample_rate);
        let mut ever_spoke = false;

        loop {
            if total_samples >= max_samples {
                eprintln!("[voime] max recording time reached");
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
            let gate_event = gate.push_window(&window, 0.01);
            let rms: f32 = (window.iter().map(|s| s * s).sum::<f32>() / window.len() as f32).sqrt();

            let is_speech =
                matches!(vad_event, VadEvent::Speech | VadEvent::SpeechStart) || rms > 0.01;

            if is_speech {
                ever_spoke = true;
                speech_samples.extend_from_slice(&window);
            }

            if ever_spoke && matches!(gate_event, VadEvent::SpeechEnd) {
                eprintln!("[voime] silence detected — stopping");
                break;
            }
        }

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
            eprintln!("[voime] VAD found no speech — transcribing full recording as fallback");
        }

        let duration_ms = (samples_to_transcribe.len() as u64 * 1000) / sample_rate as u64;

        // Enrolled-speaker identification from the full utterance buffer.
        let speaker: Option<String> = if let Some(d) = self.diarizer.as_mut() {
            d.identify(&samples_to_transcribe, sample_rate)
        } else {
            None
        };

        // Clone samples for offline diarization before they are consumed by from_pcm.
        let diarize_samples = if self.offline_diarize.is_some() {
            Some(samples_to_transcribe.clone())
        } else {
            None
        };

        let req = TranscribeRequest::from_pcm(samples_to_transcribe, sample_rate);
        let resp = self.transcriber.transcribe(&req)?;

        // Build segments; apply per-segment offline diarization if available.
        let raw_segs: Vec<VoiceSegment> = resp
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

        let segments = if let (Some((seg_path, emb_path, num_spk, threshold)), Some(samples)) =
            (self.offline_diarize.as_ref(), diarize_samples)
        {
            match OfflineDiarizer::new(seg_path, emb_path, *num_spk, *threshold)
                .and_then(|mut d| d.process(samples))
            {
                Ok(diarize_segs) => merge_with_transcript(&raw_segs, &diarize_segs),
                Err(e) => {
                    eprintln!(
                        "[voime] offline diarization failed: {e} — using enrolled-speaker fallback"
                    );
                    raw_segs
                }
            }
        } else {
            raw_segs
        };

        let transcript = resp.full_text();

        Ok(PipelineOutput {
            transcript,
            speaker,
            segments,
            duration_ms,
        })
    }
}
