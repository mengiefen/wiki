/// transcribe tests — segment merging, config, and trait boundary.
/// Actual whisper inference is gated behind #[ignore] (requires model file).
#[cfg(test)]
mod transcribe_tests {
    use cdd_voice::transcribe::{
        merge_segment_text, RawSegment, TranscribeRequest, TranscribeResponse, Transcriber,
    };

    // ── merge_segment_text ──────────────────────────────────────────────────

    // RED: single segment produces exactly its trimmed text.
    #[test]
    fn merge_single_segment() {
        let segs = vec![RawSegment {
            text: "  hello world  ".to_string(),
            start_ms: 0,
            end_ms: 1000,
            confidence: 0.0,
        }];
        assert_eq!(merge_segment_text(&segs), "hello world");
    }

    // RED: multiple segments are joined by a space.
    #[test]
    fn merge_multiple_segments_joined_by_space() {
        let segs = vec![
            RawSegment {
                text: "Hello".to_string(),
                start_ms: 0,
                end_ms: 500,
                confidence: 0.0,
            },
            RawSegment {
                text: "world".to_string(),
                start_ms: 500,
                end_ms: 1000,
                confidence: 0.0,
            },
        ];
        assert_eq!(merge_segment_text(&segs), "Hello world");
    }

    // RED: empty segment list produces an empty string.
    #[test]
    fn merge_empty_segments() {
        assert_eq!(merge_segment_text(&[]), "");
    }

    // RED: segments with only whitespace are skipped.
    #[test]
    fn merge_skips_whitespace_only_segments() {
        let segs = vec![
            RawSegment {
                text: "Hello".to_string(),
                start_ms: 0,
                end_ms: 500,
                confidence: 0.0,
            },
            RawSegment {
                text: "   ".to_string(),
                start_ms: 500,
                end_ms: 600,
                confidence: 0.0,
            },
            RawSegment {
                text: "world".to_string(),
                start_ms: 600,
                end_ms: 1000,
                confidence: 0.0,
            },
        ];
        assert_eq!(merge_segment_text(&segs), "Hello world");
    }

    // RED: segments retain chronological order in merged output.
    #[test]
    fn merge_preserves_order() {
        let segs = vec![
            RawSegment {
                text: "one".to_string(),
                start_ms: 0,
                end_ms: 300,
                confidence: 0.0,
            },
            RawSegment {
                text: "two".to_string(),
                start_ms: 300,
                end_ms: 600,
                confidence: 0.0,
            },
            RawSegment {
                text: "three".to_string(),
                start_ms: 600,
                end_ms: 900,
                confidence: 0.0,
            },
        ];
        assert_eq!(merge_segment_text(&segs), "one two three");
    }

    // ── TranscribeRequest / TranscribeResponse structures ──────────────────

    // RED: TranscribeRequest can be constructed from a PCM buffer.
    #[test]
    fn transcribe_request_from_pcm() {
        let req = TranscribeRequest::from_pcm(vec![0.0f32; 16000], 16000);
        assert_eq!(req.samples.len(), 16000);
        assert_eq!(req.sample_rate, 16000);
    }

    // RED: TranscribeResponse collects raw segments and exposes a full_text().
    #[test]
    fn transcribe_response_full_text() {
        let resp = TranscribeResponse {
            segments: vec![
                RawSegment {
                    text: "Hello".to_string(),
                    start_ms: 0,
                    end_ms: 500,
                    confidence: 0.0,
                },
                RawSegment {
                    text: "world".to_string(),
                    start_ms: 500,
                    end_ms: 1000,
                    confidence: 0.0,
                },
            ],
            duration_ms: 1000,
        };
        assert_eq!(resp.full_text(), "Hello world");
        assert_eq!(resp.duration_ms, 1000);
    }

    // ── Mock Transcriber trait ──────────────────────────────────────────────

    // RED: a mock Transcriber implementation can be used in place of the real one.
    struct MockTranscriber {
        fixed_text: String,
    }

    impl Transcriber for MockTranscriber {
        fn transcribe(&self, req: &TranscribeRequest) -> anyhow::Result<TranscribeResponse> {
            Ok(TranscribeResponse {
                segments: vec![RawSegment {
                    text: self.fixed_text.clone(),
                    start_ms: 0,
                    end_ms: req.samples.len() as u64 * 1000 / req.sample_rate as u64,
                    confidence: 0.0,
                }],
                duration_ms: req.samples.len() as u64 * 1000 / req.sample_rate as u64,
            })
        }
    }

    #[test]
    fn mock_transcriber_returns_fixed_text() {
        let t = MockTranscriber {
            fixed_text: "test transcript".to_string(),
        };
        let req = TranscribeRequest::from_pcm(vec![0.0f32; 16000], 16000);
        let resp = t.transcribe(&req).unwrap();
        assert_eq!(resp.full_text(), "test transcript");
        assert_eq!(resp.duration_ms, 1000);
    }
}
