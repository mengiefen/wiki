/// diarize tests — pure PCM feature extraction and speaker assignment.
/// No audio hardware or ML model required.
#[cfg(test)]
mod diarize_tests {
    use cdd_voice::diarize::{cosine_sim, extract_features, FEATURE_DIM};

    // ── Feature extraction ──────────────────────────────────────────────────

    // RED: extract_features must return a vector of exactly FEATURE_DIM floats.
    #[test]
    fn extract_features_returns_correct_dim() {
        let samples: Vec<f32> = (0..1600).map(|i| (i as f32 * 0.01).sin()).collect();
        let feats = extract_features(&samples);
        assert_eq!(
            feats.len(),
            FEATURE_DIM,
            "feature dim must equal FEATURE_DIM"
        );
    }

    // RED: silence (all zeros) must produce a feature vector of all zeros.
    #[test]
    fn extract_features_silence_is_zero() {
        let samples = vec![0.0f32; 1600];
        let feats = extract_features(&samples);
        for (i, &v) in feats.iter().enumerate() {
            assert_eq!(v, 0.0, "silence feature[{i}] should be 0, got {v}");
        }
    }

    // RED: a pure sine wave must have non-zero energy.
    #[test]
    fn extract_features_sine_has_nonzero_energy() {
        let samples: Vec<f32> = (0..1600).map(|i| (i as f32 * 0.1).sin()).collect();
        let feats = extract_features(&samples);
        // Index 0 is the RMS energy feature.
        assert!(feats[0] > 0.0, "RMS energy must be > 0 for a sine wave");
    }

    // RED: a high-frequency square wave must have a higher ZCR than a DC offset.
    #[test]
    fn extract_features_zcr_increases_with_frequency() {
        // Alternating +1/-1 — maximum zero-crossing rate
        let hi_freq: Vec<f32> = (0..1600)
            .map(|i| if i % 2 == 0 { 1.0 } else { -1.0 })
            .collect();
        // DC offset — zero crossings = 0
        let dc: Vec<f32> = vec![0.5f32; 1600];

        let feats_hi = extract_features(&hi_freq);
        let feats_dc = extract_features(&dc);

        // Index 1 is the ZCR feature.
        assert!(
            feats_hi[1] > feats_dc[1],
            "ZCR of high-freq signal ({}) must exceed DC ({})",
            feats_hi[1],
            feats_dc[1]
        );
    }

    // RED: extract_features on empty input must return a zero vector without panic.
    #[test]
    fn extract_features_empty_input_no_panic() {
        let feats = extract_features(&[]);
        assert_eq!(feats.len(), FEATURE_DIM);
        assert!(feats.iter().all(|&v| v == 0.0));
    }

    // ── Cosine similarity ───────────────────────────────────────────────────

    // RED: identical vectors must have cosine similarity of 1.0.
    #[test]
    fn cosine_sim_identical_vectors() {
        let v = vec![1.0f32, 2.0, 3.0];
        let sim = cosine_sim(&v, &v);
        assert!(
            (sim - 1.0).abs() < 1e-5,
            "identical vecs should have sim=1, got {sim}"
        );
    }

    // RED: orthogonal vectors must have cosine similarity of 0.0.
    #[test]
    fn cosine_sim_orthogonal_vectors() {
        let a = vec![1.0f32, 0.0, 0.0];
        let b = vec![0.0f32, 1.0, 0.0];
        let sim = cosine_sim(&a, &b);
        assert!(
            (sim - 0.0).abs() < 1e-5,
            "orthogonal vecs should have sim=0, got {sim}"
        );
    }

    // RED: zero vector must return 0.0 without panic.
    #[test]
    fn cosine_sim_zero_vector_no_panic() {
        let zero = vec![0.0f32; 3];
        let v = vec![1.0f32, 0.0, 0.0];
        assert_eq!(cosine_sim(&zero, &v), 0.0);
        assert_eq!(cosine_sim(&v, &zero), 0.0);
    }

    // RED: opposite vectors must have cosine similarity of -1.0.
    #[test]
    fn cosine_sim_opposite_vectors() {
        let a = vec![1.0f32, 0.0];
        let b = vec![-1.0f32, 0.0];
        let sim = cosine_sim(&a, &b);
        assert!(
            (sim + 1.0).abs() < 1e-5,
            "opposite vecs should have sim=-1, got {sim}"
        );
    }

    // ── Segment diarization ─────────────────────────────────────────────────

    // RED: assign_speaker returns None when store is empty.
    #[test]
    fn assign_speaker_empty_store_returns_none() {
        use cdd_voice::diarize::assign_speaker;
        use cdd_voice::speaker_store::SpeakerStore;
        use tempfile::TempDir;

        let dir = TempDir::new().unwrap();
        let store = SpeakerStore::new(dir.path().join("speakers"));
        let query = vec![1.0f32, 0.0, 0.0];
        let result = assign_speaker(&query, &store, 0.5).unwrap();
        assert!(result.is_none(), "empty store must return None");
    }

    // RED: assign_speaker returns the matching speaker when similarity exceeds threshold.
    #[test]
    fn assign_speaker_returns_match_above_threshold() {
        use cdd_voice::diarize::assign_speaker;
        use cdd_voice::speaker_store::SpeakerStore;
        use tempfile::TempDir;

        let dir = TempDir::new().unwrap();
        let mut store = SpeakerStore::new(dir.path().join("speakers"));
        store.enroll("Alice", vec![vec![1.0f32, 0.0, 0.0]]).unwrap();
        store.enroll("Bob", vec![vec![0.0f32, 1.0, 0.0]]).unwrap();

        // Query very close to Alice
        let query = vec![0.99f32, 0.14, 0.0];
        let result = assign_speaker(&query, &store, 0.5).unwrap();
        assert_eq!(result.as_deref(), Some("Alice"));
    }

    // RED: assign_speaker returns None when best similarity is below threshold.
    #[test]
    fn assign_speaker_none_below_threshold() {
        use cdd_voice::diarize::assign_speaker;
        use cdd_voice::speaker_store::SpeakerStore;
        use tempfile::TempDir;

        let dir = TempDir::new().unwrap();
        let mut store = SpeakerStore::new(dir.path().join("speakers"));
        store.enroll("Alice", vec![vec![1.0f32, 0.0, 0.0]]).unwrap();

        // Orthogonal — sim = 0, below any positive threshold
        let query = vec![0.0f32, 1.0, 0.0];
        let result = assign_speaker(&query, &store, 0.5).unwrap();
        assert!(result.is_none());
    }
}
