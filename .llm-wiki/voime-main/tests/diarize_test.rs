/// diarize tests — speaker assignment.
/// No audio hardware or ML model required.
///
/// NOTE: `extract_features`, `cosine_sim`, and `FEATURE_DIM` were removed when
/// the hand-rolled DFT feature extractor was replaced by the neural
/// `SherpaEmbeddingExtractor`.  Cosine-similarity tests live in
/// `voime::embedding` tests; feature-extraction tests are model-gated
/// (see `#[ignore]` tests in `embedding.rs`).
#[cfg(test)]
mod diarize_tests {
    use tempfile::TempDir;
    use voime::diarize::assign_speaker;
    use voime::embedding::cosine_similarity;
    use voime::speaker_store::SpeakerStore;

    // ── Cosine similarity (delegated to embedding module) ───────────────────

    #[test]
    fn cosine_sim_identical_vectors() {
        let v = vec![1.0f32, 2.0, 3.0];
        let sim = cosine_similarity(&v, &v);
        assert!(
            (sim - 1.0).abs() < 1e-5,
            "identical vecs should have sim=1, got {sim}"
        );
    }

    #[test]
    fn cosine_sim_orthogonal_vectors() {
        let a = vec![1.0f32, 0.0, 0.0];
        let b = vec![0.0f32, 1.0, 0.0];
        let sim = cosine_similarity(&a, &b);
        assert!(
            (sim - 0.0).abs() < 1e-5,
            "orthogonal vecs should have sim=0, got {sim}"
        );
    }

    #[test]
    fn cosine_sim_zero_vector_no_panic() {
        let zero = vec![0.0f32; 3];
        let v = vec![1.0f32, 0.0, 0.0];
        assert_eq!(cosine_similarity(&zero, &v), 0.0);
        assert_eq!(cosine_similarity(&v, &zero), 0.0);
    }

    #[test]
    fn cosine_sim_opposite_vectors() {
        let a = vec![1.0f32, 0.0];
        let b = vec![-1.0f32, 0.0];
        let sim = cosine_similarity(&a, &b);
        assert!(
            (sim + 1.0).abs() < 1e-5,
            "opposite vecs should have sim=-1, got {sim}"
        );
    }

    // ── assign_speaker ───────────────────────────────────────────────────────

    #[test]
    fn assign_speaker_empty_store_returns_none() {
        let dir = TempDir::new().unwrap();
        let store = SpeakerStore::new(dir.path().join("speakers"));
        let query = vec![1.0f32, 0.0, 0.0];
        let result = assign_speaker(&query, &store, 0.5).unwrap();
        assert!(result.is_none(), "empty store must return None");
    }

    #[test]
    fn assign_speaker_returns_match_above_threshold() {
        let dir = TempDir::new().unwrap();
        let mut store = SpeakerStore::new(dir.path().join("speakers"));
        store.enroll("Alice", vec![vec![1.0f32, 0.0, 0.0]]).unwrap();
        store.enroll("Bob", vec![vec![0.0f32, 1.0, 0.0]]).unwrap();

        let query = vec![0.99f32, 0.14, 0.0];
        let result = assign_speaker(&query, &store, 0.5).unwrap();
        assert_eq!(result.as_deref(), Some("Alice"));
    }

    #[test]
    fn assign_speaker_none_below_threshold() {
        let dir = TempDir::new().unwrap();
        let mut store = SpeakerStore::new(dir.path().join("speakers"));
        store.enroll("Alice", vec![vec![1.0f32, 0.0, 0.0]]).unwrap();

        let query = vec![0.0f32, 1.0, 0.0];
        let result = assign_speaker(&query, &store, 0.5).unwrap();
        assert!(result.is_none());
    }
}
