/// model_manager tests — RED first, then implement to make GREEN.
///
/// Strategy: tests use a temporary directory so they never touch the real
/// ~/.local/share/cdd-desk/voice-models directory. Heavy network tests
/// (actual_download) are marked #[ignore] so they only run manually.
#[cfg(test)]
mod model_manager_tests {
    use cdd_voice::model_manager::{ModelManager, ModelStatus};
    use cdd_voice::types::{VoiceConfig, WhisperModel};
    use std::fs;
    use tempfile::TempDir;

    fn tmp_config(dir: &TempDir) -> VoiceConfig {
        let mut cfg = VoiceConfig::default_with_model(WhisperModel::TinyEn);
        cfg.models_dir = dir.path().join("models");
        cfg.speakers_dir = dir.path().join("speakers");
        cfg
    }

    // RED: ModelManager::new must accept a VoiceConfig and return Ok.
    #[test]
    fn model_manager_new_ok() {
        let dir = TempDir::new().unwrap();
        let cfg = tmp_config(&dir);
        ModelManager::new(cfg).expect("should construct without error");
    }

    // RED: model_status returns Missing when the model file does not exist.
    #[test]
    fn model_status_missing_when_no_file() {
        let dir = TempDir::new().unwrap();
        let cfg = tmp_config(&dir);
        let mm = ModelManager::new(cfg).unwrap();
        assert_eq!(mm.model_status(), ModelStatus::Missing);
    }

    // RED: model_status returns Present when the whisper model file exists and
    // is larger than the expected minimum size.
    #[test]
    fn model_status_present_when_file_exists_and_large_enough() {
        let dir = TempDir::new().unwrap();
        let cfg = tmp_config(&dir);
        fs::create_dir_all(&cfg.models_dir).unwrap();
        // Write a fake file that exceeds tiny.en minimum (70 MB).
        // We don't write 70 MB; instead we rely on a size-check function
        // being patchable for tests. The manager uses cfg.whisper_model.expected_min_bytes().
        // For testing purposes we write exactly `expected_min_bytes` + 1 byte.
        let path = cfg.whisper_model_path();
        let min = cfg.whisper_model.expected_min_bytes();
        // Sparse file trick — just seek + write 1 byte at offset `min`.
        use std::io::{Seek, SeekFrom, Write};
        let mut f = fs::File::create(&path).unwrap();
        f.seek(SeekFrom::Start(min)).unwrap();
        f.write_all(&[0u8]).unwrap();

        let mm = ModelManager::new(cfg).unwrap();
        assert_eq!(mm.model_status(), ModelStatus::Present);
    }

    // RED: model_status returns Corrupt when the file is smaller than expected.
    #[test]
    fn model_status_corrupt_when_file_too_small() {
        let dir = TempDir::new().unwrap();
        let cfg = tmp_config(&dir);
        fs::create_dir_all(&cfg.models_dir).unwrap();
        let path = cfg.whisper_model_path();
        fs::write(&path, b"tiny truncated file").unwrap();

        let mm = ModelManager::new(cfg).unwrap();
        assert_eq!(mm.model_status(), ModelStatus::Corrupt);
    }

    // RED: vad_model_status returns Missing when silero_vad.onnx absent.
    #[test]
    fn vad_status_missing_when_no_file() {
        let dir = TempDir::new().unwrap();
        let cfg = tmp_config(&dir);
        let mm = ModelManager::new(cfg).unwrap();
        assert_eq!(mm.vad_model_status(), ModelStatus::Missing);
    }

    // RED: vad_model_status returns Present when silero_vad.onnx exists (any non-zero size).
    #[test]
    fn vad_status_present_when_file_exists() {
        let dir = TempDir::new().unwrap();
        let cfg = tmp_config(&dir);
        fs::create_dir_all(&cfg.models_dir).unwrap();
        fs::write(cfg.silero_vad_path(), vec![0u8; 100]).unwrap();

        let mm = ModelManager::new(cfg).unwrap();
        assert_eq!(mm.vad_model_status(), ModelStatus::Present);
    }

    // RED: ensure_models_dir creates the directory if absent.
    #[test]
    fn ensure_models_dir_creates_directory() {
        let dir = TempDir::new().unwrap();
        let cfg = tmp_config(&dir);
        // models_dir does NOT exist yet
        assert!(!cfg.models_dir.exists());
        let mm = ModelManager::new(cfg.clone()).unwrap();
        mm.ensure_dirs().expect("should create dirs");
        assert!(cfg.models_dir.exists());
        assert!(cfg.speakers_dir.exists());
    }

    // RED: models_ready returns false when either model is missing.
    #[test]
    fn models_ready_false_when_missing() {
        let dir = TempDir::new().unwrap();
        let cfg = tmp_config(&dir);
        let mm = ModelManager::new(cfg).unwrap();
        assert!(!mm.models_ready());
    }

    // RED: models_ready returns true only when both whisper and vad are Present.
    #[test]
    fn models_ready_true_when_both_present() {
        let dir = TempDir::new().unwrap();
        let cfg = tmp_config(&dir);
        fs::create_dir_all(&cfg.models_dir).unwrap();

        // Create large-enough whisper stub
        use std::io::{Seek, SeekFrom, Write};
        let mut f = fs::File::create(cfg.whisper_model_path()).unwrap();
        f.seek(SeekFrom::Start(cfg.whisper_model.expected_min_bytes()))
            .unwrap();
        f.write_all(&[0u8]).unwrap();

        // Create vad stub
        fs::write(cfg.silero_vad_path(), vec![0u8; 100]).unwrap();

        let mm = ModelManager::new(cfg).unwrap();
        assert!(mm.models_ready());
    }
}
