use crate::types::VoiceConfig;
use anyhow::{Context, Result};
use std::fs;

/// Describes the on-disk state of a model file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModelStatus {
    /// File does not exist.
    Missing,
    /// File exists but is smaller than the expected minimum size.
    Corrupt,
    /// File exists and meets the minimum size requirement.
    Present,
}

/// Manages local model files: status checks, directory creation, and downloads.
pub struct ModelManager {
    config: VoiceConfig,
}

impl ModelManager {
    /// Create a new `ModelManager` bound to `config`.
    pub fn new(config: VoiceConfig) -> Result<Self> {
        Ok(Self { config })
    }

    /// Check the on-disk status of the Whisper GGML model file.
    pub fn model_status(&self) -> ModelStatus {
        let path = self.config.whisper_model_path();
        match fs::metadata(&path) {
            Err(_) => ModelStatus::Missing,
            Ok(meta) => {
                if meta.len() > self.config.whisper_model.expected_min_bytes() {
                    ModelStatus::Present
                } else {
                    ModelStatus::Corrupt
                }
            }
        }
    }

    /// Check the on-disk status of the Silero VAD ONNX model file.
    pub fn vad_model_status(&self) -> ModelStatus {
        let path = self.config.silero_vad_path();
        match fs::metadata(&path) {
            Err(_) => ModelStatus::Missing,
            Ok(meta) => {
                if meta.len() > 0 {
                    ModelStatus::Present
                } else {
                    ModelStatus::Corrupt
                }
            }
        }
    }

    /// Check the on-disk status of the speakernet embedding ONNX model.
    pub fn speakernet_status(&self) -> ModelStatus {
        match fs::metadata(&self.config.embedding_model) {
            Err(_) => ModelStatus::Missing,
            Ok(meta) => {
                if meta.len() > 0 {
                    ModelStatus::Present
                } else {
                    ModelStatus::Corrupt
                }
            }
        }
    }

    /// Check the on-disk status of the pyannote segmentation ONNX model.
    pub fn segmentation_model_status(&self) -> ModelStatus {
        match fs::metadata(&self.config.diarize.segmentation_model) {
            Err(_) => ModelStatus::Missing,
            Ok(meta) => {
                if meta.len() > 0 {
                    ModelStatus::Present
                } else {
                    ModelStatus::Corrupt
                }
            }
        }
    }

    /// Check the on-disk status of the eres2net batch embedding ONNX model.
    pub fn batch_embedding_status(&self) -> ModelStatus {
        match fs::metadata(&self.config.diarize.batch_embedding_model) {
            Err(_) => ModelStatus::Missing,
            Ok(meta) => {
                if meta.len() > 0 {
                    ModelStatus::Present
                } else {
                    ModelStatus::Corrupt
                }
            }
        }
    }

    /// Returns `true` only when both the Whisper model and the VAD model are present.
    pub fn models_ready(&self) -> bool {
        self.model_status() == ModelStatus::Present
            && self.vad_model_status() == ModelStatus::Present
    }

    /// Create models_dir and speakers_dir on disk if they do not already exist.
    pub fn ensure_dirs(&self) -> Result<()> {
        fs::create_dir_all(&self.config.models_dir)
            .with_context(|| format!("create models_dir {:?}", self.config.models_dir))?;
        fs::create_dir_all(&self.config.speakers_dir)
            .with_context(|| format!("create speakers_dir {:?}", self.config.speakers_dir))?;
        Ok(())
    }

    /// Download a model file from `url` to `dest`, streaming with a progress bar.
    /// This is `async` because it requires the Tokio runtime (called only from `main`).
    #[cfg(not(test))]
    pub async fn download_model(
        &self,
        url: &str,
        dest: &std::path::Path,
        label: &str,
    ) -> Result<()> {
        use futures_util::stream::StreamExt;
        use indicatif::{ProgressBar, ProgressStyle};
        use tokio::io::AsyncWriteExt;

        self.ensure_dirs()?;

        let resp = reqwest::get(url)
            .await
            .with_context(|| format!("GET {url}"))?;

        anyhow::ensure!(
            resp.status().is_success(),
            "HTTP {} downloading {label} from {url}",
            resp.status()
        );

        let total = resp.content_length();

        let pb = ProgressBar::new(total.unwrap_or(0));
        pb.set_style(
            ProgressStyle::with_template(
                "{msg} [{bar:40.cyan/blue}] {bytes}/{total_bytes} ({eta})",
            )
            .unwrap()
            .progress_chars("=> "),
        );
        pb.set_message(format!("Downloading {label}"));

        // Ensure the destination directory exists (important for user-supplied paths).
        if let Some(parent) = dest.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .with_context(|| format!("create dir {:?}", parent))?;
        }

        let tmp_path = dest.with_extension("tmp");
        let mut file = tokio::fs::File::create(&tmp_path)
            .await
            .with_context(|| format!("create tmp file {:?}", tmp_path))?;

        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.context("stream chunk error")?;
            let chunk: &[u8] = &chunk;
            pb.inc(chunk.len() as u64);
            file.write_all(&chunk)
                .await
                .context("write chunk to file")?;
        }
        file.flush().await.context("flush")?;
        drop(file);

        tokio::fs::rename(&tmp_path, dest)
            .await
            .with_context(|| format!("rename {:?} → {:?}", tmp_path, dest))?;
        pb.finish_with_message(format!("{label} ready"));
        Ok(())
    }

    /// Download whisper model if not already present.
    #[cfg(not(test))]
    pub async fn ensure_whisper_model(&self) -> Result<()> {
        if self.model_status() == ModelStatus::Present {
            return Ok(());
        }
        let url = self.config.whisper_model.download_url();
        let dest = self.config.whisper_model_path();
        self.download_model(url, &dest, self.config.whisper_model.file_name())
            .await
    }

    /// Download Silero VAD model if not already present.
    #[cfg(not(test))]
    pub async fn ensure_vad_model(&self) -> Result<()> {
        if self.vad_model_status() == ModelStatus::Present {
            return Ok(());
        }
        const URL: &str =
            "https://github.com/snakers4/silero-vad/raw/master/src/silero_vad/data/silero_vad.onnx";
        let dest = self.config.silero_vad_path();
        self.download_model(URL, &dest, "silero_vad.onnx").await
    }

    /// Download the speakernet real-time speaker embedding model if not already present.
    #[cfg(not(test))]
    pub async fn ensure_speakernet_model(&self) -> Result<()> {
        if self.speakernet_status() == ModelStatus::Present {
            return Ok(());
        }
        const URL: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/nemo_en_speakerverification_speakernet.onnx";
        self.download_model(
            URL,
            &self.config.embedding_model,
            "nemo_en_speakerverification_speakernet.onnx",
        )
        .await
    }

    /// Download the pyannote segmentation model (batch diarization) if not already present.
    #[cfg(not(test))]
    pub async fn ensure_segmentation_model(&self) -> Result<()> {
        if self.segmentation_model_status() == ModelStatus::Present {
            return Ok(());
        }
        const URL: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2";
        // The tarball extracts to a directory; download to a staging file then extract.
        let dest = &self.config.diarize.segmentation_model;
        // Ensure the parent directory exists (e.g. sherpa-onnx-pyannote-segmentation-3-0/).
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)
                .with_context(|| format!("create segmentation model dir {:?}", parent))?;
        }
        let tar_path = dest.parent().unwrap_or(dest).with_extension("tar.bz2");
        self.download_model(
            URL,
            &tar_path,
            "sherpa-onnx-pyannote-segmentation-3-0.tar.bz2",
        )
        .await?;
        // Extract — the archive contains model.onnx at the root of the dir.
        let output = std::process::Command::new("tar")
            .args([
                "-xjf",
                tar_path.to_str().unwrap_or_default(),
                "--strip-components=1",
                "-C",
                dest.parent().unwrap_or(dest).to_str().unwrap_or_default(),
            ])
            .output()
            .context("tar extraction failed for pyannote segmentation model")?;
        anyhow::ensure!(
            output.status.success(),
            "tar exited non-zero: {:?}",
            output.status
        );
        let _ = fs::remove_file(&tar_path);
        Ok(())
    }

    /// Download the eres2net batch speaker embedding model if not already present.
    #[cfg(not(test))]
    pub async fn ensure_batch_embedding_model(&self) -> Result<()> {
        if self.batch_embedding_status() == ModelStatus::Present {
            return Ok(());
        }
        const URL: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx";
        self.download_model(
            URL,
            &self.config.diarize.batch_embedding_model,
            "3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx",
        )
        .await
    }

    /// Ensure all models are downloaded; called at CLI startup.
    #[cfg(not(test))]
    pub async fn ensure_models(&self) -> Result<()> {
        self.ensure_dirs()?;
        self.ensure_whisper_model().await?;
        self.ensure_vad_model().await?;
        self.ensure_speakernet_model().await?;
        self.ensure_segmentation_model().await?;
        self.ensure_batch_embedding_model().await?;
        Ok(())
    }
}
