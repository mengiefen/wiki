use crate::speaker_store::{SpeakerStore, SpeakerStoreError};

/// Number of scalar features in a `FeatureVector`.
/// Currently: [rms_energy, zero_crossing_rate, spectral_centroid_approx, … padded to 8].
pub const FEATURE_DIM: usize = 8;

/// A fixed-size feature vector extracted from a PCM audio window.
pub type FeatureVector = Vec<f32>;

/// Extract a lightweight feature vector from `samples` (mono f32 PCM at 16 kHz).
///
/// Features (indices):
///   0 — RMS energy (normalised 0‥1)
///   1 — Zero-crossing rate (normalised 0‥1)
///   2 — Spectral centroid approximation (normalised 0‥1)
///   3 — Low-band energy ratio (0‥32 bins vs total)
///   4‥7 — Reserved (0.0)
pub fn extract_features(samples: &[f32]) -> FeatureVector {
    let mut feats = vec![0.0f32; FEATURE_DIM];
    if samples.is_empty() {
        return feats;
    }

    let n = samples.len() as f32;

    // Feature 0: RMS energy
    let rms = (samples.iter().map(|s| s * s).sum::<f32>() / n).sqrt();
    feats[0] = rms.min(1.0);

    // Feature 1: Zero-crossing rate (normalised by num samples)
    let zcr = samples
        .windows(2)
        .filter(|w| (w[0] >= 0.0) != (w[1] >= 0.0))
        .count() as f32
        / n;
    feats[1] = zcr;

    // Feature 2: Simplified spectral centroid via magnitude-weighted frequency index.
    // Uses the naive DFT magnitude approximation on first 256 samples.
    let fft_len = samples.len().min(256);
    let fft_samples = &samples[..fft_len];
    let mut magnitudes = vec![0.0f32; fft_len / 2];
    let mut total_mag = 0.0f32;
    let mut weighted_bin = 0.0f32;
    for k in 0..fft_len / 2 {
        let re: f32 = fft_samples
            .iter()
            .enumerate()
            .map(|(n, &s)| {
                s * (2.0 * std::f32::consts::PI * k as f32 * n as f32 / fft_len as f32).cos()
            })
            .sum();
        let im: f32 = fft_samples
            .iter()
            .enumerate()
            .map(|(n, &s)| {
                -s * (2.0 * std::f32::consts::PI * k as f32 * n as f32 / fft_len as f32).sin()
            })
            .sum();
        let mag = (re * re + im * im).sqrt();
        magnitudes[k] = mag;
        total_mag += mag;
        weighted_bin += k as f32 * mag;
    }
    feats[2] = if total_mag > 0.0 {
        (weighted_bin / total_mag) / (fft_len as f32 / 2.0)
    } else {
        0.0
    };

    // Feature 3: Low-band energy ratio (bins 0..32 vs total)
    let low_energy: f32 = magnitudes.iter().take(32).sum();
    feats[3] = if total_mag > 0.0 {
        low_energy / total_mag
    } else {
        0.0
    };

    feats
}

/// Cosine similarity between two vectors. Returns 0.0 for zero-norm inputs.
pub fn cosine_sim(a: &[f32], b: &[f32]) -> f32 {
    let dot: f32 = a.iter().zip(b.iter()).map(|(x, y)| x * y).sum();
    let na: f32 = a.iter().map(|x| x * x).sum::<f32>().sqrt();
    let nb: f32 = b.iter().map(|x| x * x).sum::<f32>().sqrt();
    if na == 0.0 || nb == 0.0 {
        0.0
    } else {
        dot / (na * nb)
    }
}

/// Identify the best-matching enrolled speaker for `query`.
///
/// Delegates to `SpeakerStore::identify` after computing cosine similarity
/// against all enrolled embeddings.
pub fn assign_speaker(
    query: &FeatureVector,
    store: &SpeakerStore,
    threshold: f32,
) -> Result<Option<String>, SpeakerStoreError> {
    store.identify(query, threshold)
}
