//! Speaker identification helpers.
//!
//! `assign_speaker` takes a pre-computed embedding (from `EmbeddingExtractor::extract`)
//! and looks up the best match in the `SpeakerStore`.  The hand-rolled DFT feature
//! extraction has been removed — use a neural embedding model instead.

use crate::speaker_store::{SpeakerStore, SpeakerStoreError};

/// Identify the best-matching enrolled speaker for `query_embedding`.
///
/// Returns `Ok(Some(name))` when the best average cosine similarity across all
/// enrollment embeddings for a speaker exceeds `threshold`, else `Ok(None)`.
pub fn assign_speaker(
    query: &[f32],
    store: &SpeakerStore,
    threshold: f32,
) -> Result<Option<String>, SpeakerStoreError> {
    store.identify(query, threshold)
}
