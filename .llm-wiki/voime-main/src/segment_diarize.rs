//! Per-segment real-time speaker identification.
//!
//! `SegmentDiarizer` wraps an `EmbeddingExtractor` and a `SpeakerStore`.
//! For each VAD segment it:
//!   1. Extracts a neural embedding from the PCM samples.
//!   2. Searches enrolled speakers using cosine similarity.
//!   3. Optionally auto-enrolls unknown speakers.

use crate::{embedding::EmbeddingExtractor, speaker_store::SpeakerStore};

// ── SegmentDiarizer ───────────────────────────────────────────────────────────

pub struct SegmentDiarizer {
    pub store: SpeakerStore,
    pub extractor: Box<dyn EmbeddingExtractor>,
    /// Cosine similarity threshold for a known-speaker match.
    pub threshold: f32,
    /// When `true`, voices that fall below `threshold` are automatically
    /// enrolled as new anonymous speakers (`speaker_0`, `speaker_1`, …).
    pub auto_enroll: bool,
}

impl SegmentDiarizer {
    pub fn new(
        store: SpeakerStore,
        extractor: Box<dyn EmbeddingExtractor>,
        threshold: f32,
        auto_enroll: bool,
    ) -> Self {
        Self {
            store,
            extractor,
            threshold,
            auto_enroll,
        }
    }

    /// Identify (or auto-enrol) the speaker in `samples`.
    ///
    /// Returns `Some(name)` if a known speaker matches or auto-enrol is on,
    /// otherwise `None`.
    pub fn identify(&mut self, samples: &[f32], sample_rate: u32) -> Option<String> {
        let embedding = match self.extractor.extract(samples, sample_rate) {
            Ok(e) => e,
            Err(e) => {
                eprintln!("[diarize] embedding failed: {e}");
                return None;
            }
        };

        // Try matching against enrolled speakers.
        match self.store.identify(&embedding, self.threshold) {
            Ok(Some(name)) => return Some(name),
            Ok(None) => {}
            Err(e) => {
                eprintln!("[diarize] store identify error: {e}");
                return None;
            }
        }

        // Unknown speaker — auto-enrol if enabled.
        if self.auto_enroll {
            let count = self.store.list().map(|v| v.len()).unwrap_or(0);
            let name = format!("speaker_{count}");
            if let Err(e) = self.store.enroll(&name, vec![embedding]) {
                eprintln!("[diarize] auto-enrol failed: {e}");
                return None;
            }
            return Some(name);
        }

        None
    }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use tempfile::TempDir;

    use super::SegmentDiarizer;
    use crate::{embedding::EmbeddingExtractor, speaker_store::SpeakerStore};

    // Minimal in-process extractor that returns a pre-configured constant vector.
    // Used only in tests — no model files needed.
    struct ConstantExtractor(Vec<f32>);

    impl EmbeddingExtractor for ConstantExtractor {
        fn extract(&mut self, _samples: &[f32], _sr: u32) -> anyhow::Result<Vec<f32>> {
            Ok(self.0.clone())
        }
        fn embedding_dim(&self) -> usize {
            self.0.len()
        }
    }

    fn make_diarizer(
        dir: &TempDir,
        embedding: Vec<f32>,
        threshold: f32,
        auto_enroll: bool,
    ) -> SegmentDiarizer {
        let store = SpeakerStore::new(dir.path().join("speakers"));
        SegmentDiarizer::new(
            store,
            Box::new(ConstantExtractor(embedding)),
            threshold,
            auto_enroll,
        )
    }

    #[test]
    fn empty_store_returns_none() {
        let dir = TempDir::new().unwrap();
        let mut d = make_diarizer(&dir, vec![1.0, 0.0, 0.0], 0.5, false);
        assert!(d.identify(&[], 16000).is_none());
    }

    #[test]
    fn known_speaker_above_threshold_returns_name() {
        let dir = TempDir::new().unwrap();
        let mut store = SpeakerStore::new(dir.path().join("speakers"));
        store.enroll("Alice", vec![vec![1.0f32, 0.0, 0.0]]).unwrap();

        let mut d = SegmentDiarizer::new(
            store,
            Box::new(ConstantExtractor(vec![1.0f32, 0.0, 0.0])),
            0.5,
            false,
        );
        assert_eq!(d.identify(&[], 16000).as_deref(), Some("Alice"));
    }

    #[test]
    fn below_threshold_returns_none_without_auto_enroll() {
        let dir = TempDir::new().unwrap();
        let mut store = SpeakerStore::new(dir.path().join("speakers"));
        // Alice is stored as [1,0,0]; query is orthogonal [0,1,0] → sim=0
        store.enroll("Alice", vec![vec![1.0f32, 0.0, 0.0]]).unwrap();

        let mut d = SegmentDiarizer::new(
            store,
            Box::new(ConstantExtractor(vec![0.0f32, 1.0, 0.0])),
            0.5,
            false,
        );
        assert!(d.identify(&[], 16000).is_none());
    }

    #[test]
    fn auto_enroll_registers_new_speaker() {
        let dir = TempDir::new().unwrap();
        let mut d = make_diarizer(&dir, vec![1.0, 0.0, 0.0], 0.5, true);
        let name = d.identify(&[], 16000);
        assert_eq!(name.as_deref(), Some("speaker_0"));
        // Second call with the same embedding should match the enrolled speaker.
        let name2 = d.identify(&[], 16000);
        assert_eq!(name2.as_deref(), Some("speaker_0"));
    }

    #[test]
    fn auto_enroll_increments_speaker_index() {
        let dir = TempDir::new().unwrap();
        let store = SpeakerStore::new(dir.path().join("speakers"));

        // Two distinct embeddings → two distinct auto-enrolled speakers.
        struct TwoEmbeddings {
            call: usize,
        }
        impl EmbeddingExtractor for TwoEmbeddings {
            fn extract(&mut self, _s: &[f32], _sr: u32) -> anyhow::Result<Vec<f32>> {
                let v = if self.call == 0 {
                    vec![1.0f32, 0.0]
                } else {
                    vec![0.0f32, 1.0]
                };
                self.call += 1;
                Ok(v)
            }
            fn embedding_dim(&self) -> usize {
                2
            }
        }

        let mut d = SegmentDiarizer::new(store, Box::new(TwoEmbeddings { call: 0 }), 0.9, true);
        let n1 = d.identify(&[], 16000);
        let n2 = d.identify(&[], 16000);
        assert_eq!(n1.as_deref(), Some("speaker_0"));
        assert_eq!(n2.as_deref(), Some("speaker_1"));
    }

    // ── Model-gated ──────────────────────────────────────────────────────────
    //
    // Run with:
    //   VOIME_TEST_MODELS_DIR=/path/to/models cargo test -- --include-ignored

    #[test]
    #[ignore = "requires VOIME_TEST_MODELS_DIR with speakernet model"]
    fn real_extractor_identifies_enrolled_speaker() {
        use crate::embedding::SherpaEmbeddingExtractor;

        let dir = TempDir::new().unwrap();
        let models = std::env::var("VOIME_TEST_MODELS_DIR").expect("VOIME_TEST_MODELS_DIR not set");
        let model_path =
            std::path::PathBuf::from(&models).join("nemo_en_speakerverification_speakernet.onnx");

        let extractor = SherpaEmbeddingExtractor::new(&model_path).unwrap();
        let mut store = SpeakerStore::new(dir.path().join("speakers"));

        // Enrol using a synthetic sine signal (same waveform as query).
        let samples: Vec<f32> = (0..16000).map(|i| (i as f32 * 0.05).sin()).collect();
        let mut ext2 = SherpaEmbeddingExtractor::new(&model_path).unwrap();
        let enroll_emb = ext2.extract(&samples, 16000).unwrap();
        store.enroll("TestSpeaker", vec![enroll_emb]).unwrap();

        let mut d = SegmentDiarizer::new(store, Box::new(extractor), 0.7, false);
        let result = d.identify(&samples, 16000);
        assert_eq!(result.as_deref(), Some("TestSpeaker"));
    }
}
