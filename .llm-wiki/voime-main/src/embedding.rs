//! Neural speaker embedding extraction.
//!
//! `EmbeddingExtractor` is the core trait.  In production the `SherpaEmbeddingExtractor`
//! wraps `sherpa_rs::speaker_id::EmbeddingExtractor`; at test time you can spin up
//! a real extractor backed by a downloaded ONNX model (see `tests/embedding_test.rs`).

use std::path::Path;

use anyhow::Result;

// ── Trait ─────────────────────────────────────────────────────────────────────

/// Extract a fixed-dimensional speaker embedding from a PCM audio slice.
///
/// Implementations must be `Send + Sync` so they can be shared across async tasks.
pub trait EmbeddingExtractor: Send + Sync {
    /// Compute and return a speaker embedding for `samples` recorded at `sample_rate` Hz.
    fn extract(&mut self, samples: &[f32], sample_rate: u32) -> Result<Vec<f32>>;

    /// Dimensionality of the embedding vectors produced by this extractor.
    fn embedding_dim(&self) -> usize;
}

// ── SherpaEmbeddingExtractor ──────────────────────────────────────────────────

/// Production extractor backed by a `sherpa-rs` ONNX speaker-ID model
/// (e.g. `nemo_en_speakerverification_speakernet.onnx`).
pub struct SherpaEmbeddingExtractor {
    inner: sherpa_rs::speaker_id::EmbeddingExtractor,
}

impl SherpaEmbeddingExtractor {
    /// Load the ONNX model at `model_path`.
    pub fn new(model_path: impl AsRef<Path>) -> Result<Self> {
        let config = sherpa_rs::speaker_id::ExtractorConfig {
            model: model_path.as_ref().to_string_lossy().into_owned(),
            ..Default::default()
        };
        let inner = sherpa_rs::speaker_id::EmbeddingExtractor::new(config)
            .map_err(|e| anyhow::anyhow!("failed to load embedding model: {e}"))?;
        Ok(Self { inner })
    }
}

impl EmbeddingExtractor for SherpaEmbeddingExtractor {
    fn extract(&mut self, samples: &[f32], sample_rate: u32) -> Result<Vec<f32>> {
        self.inner
            .compute_speaker_embedding(samples.to_vec(), sample_rate)
            .map_err(|e| anyhow::anyhow!("embedding extraction failed: {e}"))
    }

    fn embedding_dim(&self) -> usize {
        self.inner.embedding_size as usize
    }
}

// ── cosine_similarity (shared utility) ────────────────────────────────────────

/// Cosine similarity in `[−1, 1]`. Returns `0.0` for zero-norm inputs.
pub fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    let dot: f32 = a.iter().zip(b.iter()).map(|(x, y)| x * y).sum();
    let na: f32 = a.iter().map(|x| x * x).sum::<f32>().sqrt();
    let nb: f32 = b.iter().map(|x| x * x).sum::<f32>().sqrt();
    if na == 0.0 || nb == 0.0 {
        0.0
    } else {
        dot / (na * nb)
    }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::{cosine_similarity, EmbeddingExtractor};

    #[test]
    fn cosine_identical() {
        let v = vec![1.0f32, 2.0, 3.0];
        let s = cosine_similarity(&v, &v);
        assert!((s - 1.0).abs() < 1e-5, "identical vectors → sim=1, got {s}");
    }

    #[test]
    fn cosine_orthogonal() {
        let a = vec![1.0f32, 0.0, 0.0];
        let b = vec![0.0f32, 1.0, 0.0];
        let s = cosine_similarity(&a, &b);
        assert!(
            (s - 0.0).abs() < 1e-5,
            "orthogonal vectors → sim=0, got {s}"
        );
    }

    #[test]
    fn cosine_zero_vector_no_panic() {
        let zero = vec![0.0f32; 4];
        let v = vec![1.0f32, 0.0, 0.0, 0.0];
        assert_eq!(cosine_similarity(&zero, &v), 0.0);
    }

    // ── Model-gated integration tests ────────────────────────────────────────
    //
    // Run with:
    //   VOIME_TEST_MODELS_DIR=/path/to/models cargo test -- --include-ignored
    //
    // Required model file (in $VOIME_TEST_MODELS_DIR):
    //   nemo_en_speakerverification_speakernet.onnx

    fn models_dir() -> Option<std::path::PathBuf> {
        std::env::var("VOIME_TEST_MODELS_DIR").ok().map(Into::into)
    }

    #[test]
    #[ignore = "requires VOIME_TEST_MODELS_DIR with speakernet model"]
    fn sherpa_extractor_returns_nonzero_dim() {
        let dir = models_dir().expect("VOIME_TEST_MODELS_DIR not set");
        let path = dir.join("nemo_en_speakerverification_speakernet.onnx");
        let ext = super::SherpaEmbeddingExtractor::new(&path).expect("load model");
        assert!(ext.embedding_dim() > 0, "embedding_dim must be > 0");
    }

    #[test]
    #[ignore = "requires VOIME_TEST_MODELS_DIR with speakernet model"]
    fn sherpa_extractor_consistent_dim_on_two_calls() {
        let dir = models_dir().expect("VOIME_TEST_MODELS_DIR not set");
        let path = dir.join("nemo_en_speakerverification_speakernet.onnx");
        let mut ext = super::SherpaEmbeddingExtractor::new(&path).expect("load model");
        let samples: Vec<f32> = (0..16000).map(|i| (i as f32 * 0.01).sin()).collect();
        let e1 = ext.extract(&samples, 16000).unwrap();
        let e2 = ext.extract(&samples, 16000).unwrap();
        assert_eq!(e1.len(), e2.len(), "dim must be stable across calls");
        assert_eq!(e1.len(), ext.embedding_dim());
    }

    #[test]
    #[ignore = "requires VOIME_TEST_MODELS_DIR with speakernet model"]
    fn sherpa_extractor_same_signal_high_similarity() {
        let dir = models_dir().expect("VOIME_TEST_MODELS_DIR not set");
        let path = dir.join("nemo_en_speakerverification_speakernet.onnx");
        let mut ext = super::SherpaEmbeddingExtractor::new(&path).expect("load model");
        let samples: Vec<f32> = (0..16000).map(|i| (i as f32 * 0.05).sin()).collect();
        let e1 = ext.extract(&samples, 16000).unwrap();
        let e2 = ext.extract(&samples, 16000).unwrap();
        let sim = cosine_similarity(&e1, &e2);
        assert!(sim > 0.99, "same signal should give sim≈1.0, got {sim}");
    }
}
