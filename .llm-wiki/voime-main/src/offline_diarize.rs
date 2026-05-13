//! Offline (batch) speaker diarization.
//!
//! Wraps `sherpa_rs::diarize::Diarize` (pyannote segmentation + speaker
//! embeddings + fast clustering) and provides a `merge_with_transcript` helper
//! that stamps speaker labels onto existing `VoiceSegment`s by time overlap.

use std::path::Path;

use anyhow::Result;

use crate::types::VoiceSegment;

// ── DiarizeSegment ────────────────────────────────────────────────────────────

/// A speaker-attributed time span returned by offline diarization.
#[derive(Debug, Clone)]
pub struct DiarizeSegment {
    /// Start time in seconds.
    pub start: f32,
    /// End time in seconds.
    pub end: f32,
    /// Speaker label (e.g. `"speaker_0"`).
    pub speaker: String,
}

// ── OfflineDiarizer ───────────────────────────────────────────────────────────

pub struct OfflineDiarizer {
    inner: sherpa_rs::diarize::Diarize,
}

impl OfflineDiarizer {
    /// Create a new diarizer.
    ///
    /// * `segmentation_model` — path to the pyannote segmentation ONNX model.
    /// * `embedding_model`    — path to the speaker embedding ONNX model.
    /// * `num_speakers`       — expected speaker count; `-1` for auto-detect.
    /// * `cluster_threshold`  — clustering threshold used when `num_speakers == -1`.
    pub fn new(
        segmentation_model: impl AsRef<Path>,
        embedding_model: impl AsRef<Path>,
        num_speakers: i32,
        cluster_threshold: f32,
    ) -> Result<Self> {
        let config = sherpa_rs::diarize::DiarizeConfig {
            num_clusters: if num_speakers > 0 {
                Some(num_speakers)
            } else {
                None
            },
            threshold: Some(cluster_threshold),
            ..Default::default()
        };
        let inner = sherpa_rs::diarize::Diarize::new(
            segmentation_model.as_ref().to_str().unwrap_or(""),
            embedding_model.as_ref().to_str().unwrap_or(""),
            config,
        )
        .map_err(|e| anyhow::anyhow!("failed to load diarization models: {e}"))?;
        Ok(Self { inner })
    }

    /// Run diarization on `samples` (mono f32 PCM at 16 kHz).
    ///
    /// Returns segments sorted by start time.
    pub fn process(&mut self, samples: Vec<f32>) -> Result<Vec<DiarizeSegment>> {
        let raw = self
            .inner
            .compute(samples, None)
            .map_err(|e| anyhow::anyhow!("diarization failed: {e}"))?;

        let mut segs: Vec<DiarizeSegment> = raw
            .into_iter()
            .map(|s| DiarizeSegment {
                start: s.start,
                end: s.end,
                speaker: format!("speaker_{}", s.speaker),
            })
            .collect();

        segs.sort_by(|a, b| {
            a.start
                .partial_cmp(&b.start)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        Ok(segs)
    }
}

// ── merge_with_transcript ─────────────────────────────────────────────────────

/// Assign speaker labels to `utterances` based on time overlap with `diarize_segs`.
///
/// For each utterance the diarize segment with the greatest overlap (by millisecond
/// intersection) wins.  If no segment overlaps, `speaker` is left `None`.
pub fn merge_with_transcript(
    utterances: &[VoiceSegment],
    diarize_segs: &[DiarizeSegment],
) -> Vec<VoiceSegment> {
    utterances
        .iter()
        .map(|utt| {
            let utt_start = utt.start_ms as f32 / 1000.0;
            let utt_end = utt.end_ms as f32 / 1000.0;

            let best_speaker = diarize_segs
                .iter()
                .filter_map(|seg| {
                    let overlap = f32::min(utt_end, seg.end) - f32::max(utt_start, seg.start);
                    if overlap > 0.0 {
                        Some((overlap, &seg.speaker))
                    } else {
                        None
                    }
                })
                .max_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal))
                .map(|(_, name)| name.clone());

            VoiceSegment {
                speaker: best_speaker,
                ..utt.clone()
            }
        })
        .collect()
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::{merge_with_transcript, DiarizeSegment};
    use crate::types::VoiceSegment;

    fn seg(start_ms: u64, end_ms: u64) -> VoiceSegment {
        VoiceSegment {
            text: String::new(),
            start_ms,
            end_ms,
            speaker: None,
            confidence: 1.0,
        }
    }

    fn dseg(start: f32, end: f32, speaker: &str) -> DiarizeSegment {
        DiarizeSegment {
            start,
            end,
            speaker: speaker.into(),
        }
    }

    #[test]
    fn empty_utterances_returns_empty() {
        let result = merge_with_transcript(&[], &[dseg(0.0, 2.0, "speaker_0")]);
        assert!(result.is_empty());
    }

    #[test]
    fn empty_diarize_segs_leaves_speaker_none() {
        let utts = vec![seg(0, 2000)];
        let result = merge_with_transcript(&utts, &[]);
        assert!(result[0].speaker.is_none());
    }

    #[test]
    fn exact_overlap_assigns_speaker() {
        let utts = vec![seg(0, 2000)];
        let dsegs = vec![dseg(0.0, 2.0, "speaker_0")];
        let result = merge_with_transcript(&utts, &dsegs);
        assert_eq!(result[0].speaker.as_deref(), Some("speaker_0"));
    }

    #[test]
    fn no_overlap_leaves_speaker_none() {
        let utts = vec![seg(0, 1000)];
        let dsegs = vec![dseg(2.0, 4.0, "speaker_0")];
        let result = merge_with_transcript(&utts, &dsegs);
        assert!(result[0].speaker.is_none());
    }

    #[test]
    fn picks_segment_with_greatest_overlap() {
        // Utterance 0.5s–2.5s overlaps more with speaker_1 (1–3s) than speaker_0 (0–1s).
        let utts = vec![seg(500, 2500)];
        let dsegs = vec![
            dseg(0.0, 1.0, "speaker_0"), // overlap = 0.5s
            dseg(1.0, 3.0, "speaker_1"), // overlap = 1.5s
        ];
        let result = merge_with_transcript(&utts, &dsegs);
        assert_eq!(result[0].speaker.as_deref(), Some("speaker_1"));
    }

    #[test]
    fn multiple_utterances_assigned_independently() {
        let utts = vec![seg(0, 1000), seg(2000, 3000)];
        let dsegs = vec![dseg(0.0, 1.5, "speaker_0"), dseg(1.8, 3.5, "speaker_1")];
        let result = merge_with_transcript(&utts, &dsegs);
        assert_eq!(result[0].speaker.as_deref(), Some("speaker_0"));
        assert_eq!(result[1].speaker.as_deref(), Some("speaker_1"));
    }

    // ── Model-gated ──────────────────────────────────────────────────────────
    //
    // Run with:
    //   VOIME_TEST_MODELS_DIR=/path/to/models cargo test -- --include-ignored

    #[test]
    #[ignore = "requires VOIME_TEST_MODELS_DIR with pyannote + eres2net models"]
    fn offline_diarizer_returns_sorted_segments() {
        use super::OfflineDiarizer;
        use std::path::PathBuf;

        let models = std::env::var("VOIME_TEST_MODELS_DIR").expect("VOIME_TEST_MODELS_DIR not set");
        let base = PathBuf::from(&models);
        let seg_model = base.join("sherpa-onnx-pyannote-segmentation-3-0/model.onnx");
        let emb_model = base.join("3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx");

        let mut diarizer =
            OfflineDiarizer::new(&seg_model, &emb_model, -1, 0.5).expect("load diarizer");

        // 10 s of silence + two synthetic speakers alternating (no real audio needed
        // for structure test; real accuracy tested with 0-four-speakers-zh.wav).
        let samples = vec![0.0f32; 16000 * 10];
        let segs = diarizer.process(samples).expect("process");

        // Segments must be sorted by start time.
        for w in segs.windows(2) {
            assert!(w[0].start <= w[1].start, "segments not sorted");
        }
    }
}
