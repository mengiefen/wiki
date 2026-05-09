/// speaker_store tests — pure file I/O, no audio hardware needed.
#[cfg(test)]
mod speaker_store_tests {
    use cdd_voice::speaker_store::{SpeakerStore, SpeakerStoreError};
    use tempfile::TempDir;

    fn store(dir: &TempDir) -> SpeakerStore {
        SpeakerStore::new(dir.path().join("speakers"))
    }

    fn embedding(vals: &[f32]) -> Vec<f32> {
        vals.to_vec()
    }

    // RED: new store with nonexistent dir must return an empty speaker list.
    #[test]
    fn new_store_empty_list() {
        let dir = TempDir::new().unwrap();
        let s = store(&dir);
        assert_eq!(s.list().unwrap().len(), 0);
    }

    // RED: save + load round-trip preserves name and embedding.
    #[test]
    fn save_and_load_round_trip() {
        let dir = TempDir::new().unwrap();
        let mut s = store(&dir);
        let emb = embedding(&[0.1, 0.2, 0.3]);
        let id = s.enroll("Alice", vec![emb.clone()]).unwrap();
        let profiles = s.list().unwrap();
        assert_eq!(profiles.len(), 1);
        assert_eq!(profiles[0].name, "Alice");
        assert_eq!(profiles[0].id, id);
        assert_eq!(profiles[0].embeddings[0], emb);
    }

    // RED: enrolling a second speaker produces a different id.
    #[test]
    fn two_speakers_have_distinct_ids() {
        let dir = TempDir::new().unwrap();
        let mut s = store(&dir);
        let id1 = s.enroll("Alice", vec![embedding(&[1.0, 0.0])]).unwrap();
        let id2 = s.enroll("Bob", vec![embedding(&[0.0, 1.0])]).unwrap();
        assert_ne!(id1, id2);
    }

    // RED: find_by_name returns the matching profile.
    #[test]
    fn find_by_name_returns_correct_profile() {
        let dir = TempDir::new().unwrap();
        let mut s = store(&dir);
        s.enroll("Alice", vec![embedding(&[1.0])]).unwrap();
        s.enroll("Bob", vec![embedding(&[0.0])]).unwrap();
        let p = s.find_by_name("Bob").unwrap().expect("Bob must exist");
        assert_eq!(p.name, "Bob");
    }

    // RED: find_by_name returns None for an unknown name.
    #[test]
    fn find_by_name_none_for_unknown() {
        let dir = TempDir::new().unwrap();
        let s = store(&dir);
        assert!(s.find_by_name("Unknown").unwrap().is_none());
    }

    // RED: remove deletes the speaker JSON file and it no longer appears in list().
    #[test]
    fn remove_deletes_speaker() {
        let dir = TempDir::new().unwrap();
        let mut s = store(&dir);
        let id = s.enroll("Alice", vec![embedding(&[1.0])]).unwrap();
        s.remove(&id).unwrap();
        assert_eq!(s.list().unwrap().len(), 0);
    }

    // RED: remove a nonexistent id returns a NotFound error.
    #[test]
    fn remove_nonexistent_returns_error() {
        let dir = TempDir::new().unwrap();
        let mut s = store(&dir);
        let err = s.remove("does-not-exist").unwrap_err();
        assert!(matches!(err, SpeakerStoreError::NotFound(_)));
    }

    // RED: identify returns the name of the closest speaker above threshold.
    #[test]
    fn identify_returns_best_match() {
        let dir = TempDir::new().unwrap();
        let mut s = store(&dir);
        // Alice embedding is close to [1,0,0], Bob to [0,1,0]
        s.enroll("Alice", vec![embedding(&[1.0, 0.0, 0.0])])
            .unwrap();
        s.enroll("Bob", vec![embedding(&[0.0, 1.0, 0.0])]).unwrap();

        // Query close to Alice
        let result = s.identify(&[0.95, 0.05, 0.0], 0.5).unwrap();
        assert_eq!(result.as_deref(), Some("Alice"));
    }

    // RED: identify returns None when no speaker is above threshold.
    #[test]
    fn identify_returns_none_below_threshold() {
        let dir = TempDir::new().unwrap();
        let mut s = store(&dir);
        s.enroll("Alice", vec![embedding(&[1.0, 0.0, 0.0])])
            .unwrap();

        // Query orthogonal to Alice — cosine similarity = 0
        let result = s.identify(&[0.0, 1.0, 0.0], 0.9).unwrap();
        assert!(result.is_none());
    }

    // RED: add_embedding appends a new embedding to an existing speaker.
    #[test]
    fn add_embedding_increases_sample_count() {
        let dir = TempDir::new().unwrap();
        let mut s = store(&dir);
        let id = s.enroll("Alice", vec![embedding(&[1.0, 0.0])]).unwrap();
        s.add_embedding(&id, embedding(&[0.9, 0.1])).unwrap();
        let profiles = s.list().unwrap();
        let alice = profiles.iter().find(|p| p.id == id).unwrap();
        assert_eq!(alice.embeddings.len(), 2);
        assert_eq!(alice.sample_count, 2);
    }
}
