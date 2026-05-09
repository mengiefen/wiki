use crate::types::SpeakerProfile;
use chrono::Utc;
use std::fs;
use std::path::PathBuf;
use uuid::Uuid;

#[derive(Debug)]
pub enum SpeakerStoreError {
    /// Speaker ID not found.
    NotFound(String),
    /// I/O or serialization error.
    Io(anyhow::Error),
}

impl std::fmt::Display for SpeakerStoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotFound(id) => write!(f, "speaker '{id}' not found"),
            Self::Io(e) => write!(f, "speaker store I/O error: {e}"),
        }
    }
}

impl std::error::Error for SpeakerStoreError {}

type Result<T> = std::result::Result<T, SpeakerStoreError>;

fn io_err(e: impl Into<anyhow::Error>) -> SpeakerStoreError {
    SpeakerStoreError::Io(e.into())
}

/// Persistent store for speaker enrollment profiles.
///
/// Each speaker is saved as `<dir>/<id>.json`.
pub struct SpeakerStore {
    dir: PathBuf,
}

impl SpeakerStore {
    /// Create a store rooted at `dir`. The directory is created on first write.
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }

    fn profile_path(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.json"))
    }

    fn save_profile(&self, profile: &SpeakerProfile) -> Result<()> {
        fs::create_dir_all(&self.dir).map_err(io_err)?;
        let json = serde_json::to_string_pretty(profile).map_err(io_err)?;
        fs::write(self.profile_path(&profile.id), json).map_err(io_err)?;
        Ok(())
    }

    fn load_profile(&self, id: &str) -> Result<SpeakerProfile> {
        let path = self.profile_path(id);
        let json = fs::read_to_string(&path).map_err(|_| SpeakerStoreError::NotFound(id.into()))?;
        serde_json::from_str(&json).map_err(io_err)
    }

    /// Return all enrolled speaker profiles, sorted by name.
    pub fn list(&self) -> Result<Vec<SpeakerProfile>> {
        if !self.dir.exists() {
            return Ok(vec![]);
        }
        let mut profiles = Vec::new();
        for entry in fs::read_dir(&self.dir).map_err(io_err)? {
            let entry = entry.map_err(io_err)?;
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("json") {
                let json = fs::read_to_string(&path).map_err(io_err)?;
                if let Ok(p) = serde_json::from_str::<SpeakerProfile>(&json) {
                    profiles.push(p);
                }
            }
        }
        profiles.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(profiles)
    }

    /// Enroll a new speaker with `name` and initial `embeddings`.
    /// Returns the generated UUID string.
    pub fn enroll(&mut self, name: &str, embeddings: Vec<Vec<f32>>) -> Result<String> {
        let id = Uuid::new_v4().to_string();
        let sample_count = embeddings.len();
        let profile = SpeakerProfile {
            id: id.clone(),
            name: name.to_string(),
            embeddings,
            enrolled_at: Utc::now(),
            sample_count,
        };
        self.save_profile(&profile)?;
        Ok(id)
    }

    /// Append an embedding to an existing speaker and increment `sample_count`.
    pub fn add_embedding(&mut self, id: &str, embedding: Vec<f32>) -> Result<()> {
        let mut profile = self.load_profile(id)?;
        profile.embeddings.push(embedding);
        profile.sample_count = profile.embeddings.len();
        self.save_profile(&profile)
    }

    /// Remove the speaker profile for `id`. Returns `NotFound` if absent.
    pub fn remove(&mut self, id: &str) -> Result<()> {
        let path = self.profile_path(id);
        if !path.exists() {
            return Err(SpeakerStoreError::NotFound(id.into()));
        }
        fs::remove_file(path).map_err(io_err)
    }

    /// Find the first speaker whose name matches (case-sensitive).
    pub fn find_by_name(&self, name: &str) -> Result<Option<SpeakerProfile>> {
        Ok(self.list()?.into_iter().find(|p| p.name == name))
    }

    /// Identify the closest enrolled speaker for `query_embedding`.
    ///
    /// Returns `Some(name)` when the best cosine similarity exceeds `threshold`,
    /// otherwise `None`.
    pub fn identify(&self, query: &[f32], threshold: f32) -> Result<Option<String>> {
        let profiles = self.list()?;
        let mut best_name: Option<String> = None;
        let mut best_sim = f32::NEG_INFINITY;

        for profile in &profiles {
            // Average similarity across all enrollment embeddings.
            let sim: f32 = if profile.embeddings.is_empty() {
                0.0
            } else {
                profile
                    .embeddings
                    .iter()
                    .map(|e| cosine_similarity(query, e))
                    .sum::<f32>()
                    / profile.embeddings.len() as f32
            };
            if sim > best_sim {
                best_sim = sim;
                best_name = Some(profile.name.clone());
            }
        }

        if best_sim >= threshold {
            Ok(best_name)
        } else {
            Ok(None)
        }
    }
}

/// Cosine similarity in [−1, 1]. Returns 0 for zero-length vectors.
fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    let dot: f32 = a.iter().zip(b.iter()).map(|(x, y)| x * y).sum();
    let norm_a: f32 = a.iter().map(|x| x * x).sum::<f32>().sqrt();
    let norm_b: f32 = b.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm_a == 0.0 || norm_b == 0.0 {
        0.0
    } else {
        dot / (norm_a * norm_b)
    }
}
