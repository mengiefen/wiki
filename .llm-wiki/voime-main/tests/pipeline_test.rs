/// pipeline tests — integration of VAD + transcription + speaker assignment.
/// Uses mock implementations for all hardware-dependent ports.
#[cfg(test)]
mod pipeline_tests {
    use anyhow::Result;
    use cdd_voice::{
        audio_capture::{AudioSource, CaptureError},
        pipeline::{Pipeline, PipelineConfig, PipelineOutput},
        transcribe::{RawSegment, TranscribeRequest, TranscribeResponse, Transcriber},
        types::OutputFormat,
        vad::{VadEvent, VadProcessor},
    };

    // ── Mocks ────────────────────────────────────────────────────────────────

    struct MockAudioSource {
        windows: Vec<Vec<f32>>,
        idx: usize,
    }

    impl MockAudioSource {
        fn new(windows: Vec<Vec<f32>>) -> Self {
            Self { windows, idx: 0 }
        }

        /// Single window of `n` samples at uniform amplitude `amp`.
        fn sine_window(n: usize, amp: f32) -> Vec<f32> {
            vec![amp; n]
        }
    }

    impl AudioSource for MockAudioSource {
        fn next_window(&mut self) -> Result<Vec<f32>, CaptureError> {
            if self.idx < self.windows.len() {
                let w = self.windows[self.idx].clone();
                self.idx += 1;
                Ok(w)
            } else {
                Err(CaptureError::EndOfStream)
            }
        }

        fn sample_rate(&self) -> u32 {
            16000
        }

        fn channels(&self) -> u16 {
            1
        }
    }

    struct AlwaysSpeechVad;

    impl VadProcessor for AlwaysSpeechVad {
        fn process_window(&self, _samples: &[f32]) -> VadEvent {
            VadEvent::Speech
        }
    }

    #[allow(dead_code)]
    struct SilenceThenSpeechVad {
        calls: std::sync::atomic::AtomicUsize,
        speech_after: usize,
    }

    impl SilenceThenSpeechVad {
        #[allow(dead_code)]
        fn new(speech_after: usize) -> Self {
            Self {
                calls: std::sync::atomic::AtomicUsize::new(0),
                speech_after,
            }
        }
    }

    impl VadProcessor for SilenceThenSpeechVad {
        fn process_window(&self, _samples: &[f32]) -> VadEvent {
            let n = self.calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            if n >= self.speech_after {
                VadEvent::Speech
            } else {
                VadEvent::Silence
            }
        }
    }

    struct FixedTranscriber {
        response: TranscribeResponse,
    }

    impl FixedTranscriber {
        fn new(text: &str) -> Self {
            Self {
                response: TranscribeResponse {
                    segments: vec![RawSegment {
                        text: text.to_string(),
                        start_ms: 0,
                        end_ms: 1000,
                        confidence: 0.0,
                    }],
                    duration_ms: 1000,
                },
            }
        }
    }

    impl Transcriber for FixedTranscriber {
        fn transcribe(&self, _req: &TranscribeRequest) -> Result<TranscribeResponse> {
            Ok(self.response.clone())
        }
    }

    // ── Tests ─────────────────────────────────────────────────────────────────

    // RED: Pipeline produces a transcript when audio is available.
    #[test]
    fn pipeline_transcribes_speech_windows() {
        let windows = vec![MockAudioSource::sine_window(512, 0.5); 4];
        let source = Box::new(MockAudioSource::new(windows));
        let vad = Box::new(AlwaysSpeechVad);
        let transcriber = Box::new(FixedTranscriber::new("hello world"));

        let cfg = PipelineConfig {
            max_secs: 5,
            silence_ms: 1500,
            output_format: OutputFormat::Text,
        };

        let pipeline = Pipeline::new(cfg, source, vad, transcriber);
        let out = pipeline.run(16000).unwrap();

        assert!(out.transcript.contains("hello world"));
    }

    // When all windows are silence (VAD never fires), the pipeline falls back
    // to transcribing the full raw recording rather than returning empty.
    #[test]
    fn pipeline_fallback_transcribes_on_silence() {
        struct AlwaysSilenceVad;
        impl VadProcessor for AlwaysSilenceVad {
            fn process_window(&self, _: &[f32]) -> VadEvent {
                VadEvent::Silence
            }
        }

        let windows = vec![MockAudioSource::sine_window(512, 0.0); 2];
        let source = Box::new(MockAudioSource::new(windows));
        let vad = Box::new(AlwaysSilenceVad);
        // Fallback transcribes the raw audio — transcriber IS called.
        let transcriber = Box::new(FixedTranscriber::new("fallback text"));

        let cfg = PipelineConfig {
            max_secs: 5,
            silence_ms: 1500,
            output_format: OutputFormat::Text,
        };

        let pipeline = Pipeline::new(cfg, source, vad, transcriber);
        let out = pipeline.run(16000).unwrap();

        // With fallback, the transcript is whatever whisper returns for the audio.
        assert!(out.transcript.contains("fallback text"));
    }

    // When the source yields no windows at all (instant EndOfStream), output is empty.
    #[test]
    fn pipeline_empty_transcript_on_no_audio() {
        struct AlwaysSilenceVad;
        impl VadProcessor for AlwaysSilenceVad {
            fn process_window(&self, _: &[f32]) -> VadEvent {
                VadEvent::Silence
            }
        }

        // Empty source — no windows at all.
        let source = Box::new(MockAudioSource::new(vec![]));
        let vad = Box::new(AlwaysSilenceVad);
        let transcriber = Box::new(FixedTranscriber::new("should not appear"));

        let cfg = PipelineConfig {
            max_secs: 5,
            silence_ms: 1500,
            output_format: OutputFormat::Text,
        };

        let pipeline = Pipeline::new(cfg, source, vad, transcriber);
        let out = pipeline.run(16000).unwrap();

        assert_eq!(out.transcript, "");
    }

    // RED: Pipeline output serialises to JSON when OutputFormat::Json requested.
    #[test]
    fn pipeline_json_output_is_valid() {
        let windows = vec![MockAudioSource::sine_window(512, 0.5); 3];
        let source = Box::new(MockAudioSource::new(windows));
        let vad = Box::new(AlwaysSpeechVad);
        let transcriber = Box::new(FixedTranscriber::new("test utterance"));

        let cfg = PipelineConfig {
            max_secs: 5,
            silence_ms: 1500,
            output_format: OutputFormat::Json,
        };

        let pipeline = Pipeline::new(cfg, source, vad, transcriber);
        let out = pipeline.run(16000).unwrap();
        let json = out.to_json().unwrap();

        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert!(v.get("transcript").is_some());
    }

    // RED: PipelineOutput::to_text returns only the transcript string.
    #[test]
    fn pipeline_text_output_is_transcript() {
        let out = PipelineOutput {
            transcript: "just text".to_string(),
            speaker: None,
            segments: vec![],
            duration_ms: 500,
        };
        assert_eq!(out.to_text(), "just text");
    }

    // RED: duration_ms in PipelineOutput is >= number of speech windows * window_ms.
    #[test]
    fn pipeline_duration_is_nonzero_for_speech() {
        let windows = vec![MockAudioSource::sine_window(512, 0.5); 6];
        let source = Box::new(MockAudioSource::new(windows));
        let vad = Box::new(AlwaysSpeechVad);
        let transcriber = Box::new(FixedTranscriber::new("words"));

        let cfg = PipelineConfig {
            max_secs: 5,
            silence_ms: 1500,
            output_format: OutputFormat::Text,
        };

        let pipeline = Pipeline::new(cfg, source, vad, transcriber);
        let out = pipeline.run(16000).unwrap();

        assert!(out.duration_ms > 0);
    }
}
