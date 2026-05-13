#[cfg(test)]
mod types_tests {
    use voime::types::*;

    // RED: VoiceSegment must be serializable to/from JSON with all fields preserved.
    #[test]
    fn voice_segment_roundtrips_json() {
        let seg = VoiceSegment {
            text: "hello world".to_string(),
            start_ms: 0,
            end_ms: 1200,
            speaker: Some("Alice".to_string()),
            confidence: 0.91,
        };
        let json = serde_json::to_string(&seg).expect("serialize");
        let back: VoiceSegment = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(back.text, "hello world");
        assert_eq!(back.start_ms, 0);
        assert_eq!(back.end_ms, 1200);
        assert_eq!(back.speaker.as_deref(), Some("Alice"));
        assert!((back.confidence - 0.91_f32).abs() < 1e-5);
    }

    // RED: VoiceSegment with None speaker round-trips correctly.
    #[test]
    fn voice_segment_no_speaker_roundtrips_json() {
        let seg = VoiceSegment {
            text: "bye".to_string(),
            start_ms: 1200,
            end_ms: 2400,
            speaker: None,
            confidence: 0.75,
        };
        let json = serde_json::to_string(&seg).expect("serialize");
        let back: VoiceSegment = serde_json::from_str(&json).expect("deserialize");
        assert!(back.speaker.is_none());
    }

    // RED: VoiceInputResult must collect segments and expose a plain transcript string.
    #[test]
    fn voice_input_result_roundtrips_json() {
        let result = VoiceInputResult {
            transcript: "hello world".to_string(),
            speaker: Some("Alice".to_string()),
            confidence: 0.91,
            duration_ms: 2400,
            segments: vec![VoiceSegment {
                text: "hello world".to_string(),
                start_ms: 0,
                end_ms: 2400,
                speaker: Some("Alice".to_string()),
                confidence: 0.91,
            }],
        };
        let json = serde_json::to_string(&result).expect("serialize");
        let back: VoiceInputResult = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(back.transcript, "hello world");
        assert_eq!(back.segments.len(), 1);
        assert_eq!(back.duration_ms, 2400);
    }

    // RED: WhisperModel::from_str must parse valid model names.
    #[test]
    fn whisper_model_from_str_valid() {
        assert_eq!(
            WhisperModel::from_str("tiny.en"),
            Some(WhisperModel::TinyEn)
        );
        assert_eq!(
            WhisperModel::from_str("base.en"),
            Some(WhisperModel::BaseEn)
        );
        assert_eq!(
            WhisperModel::from_str("small.en"),
            Some(WhisperModel::SmallEn)
        );
    }

    // RED: WhisperModel::from_str must return None for unknown names.
    #[test]
    fn whisper_model_from_str_unknown_is_none() {
        assert_eq!(WhisperModel::from_str("medium"), None);
        assert_eq!(WhisperModel::from_str(""), None);
    }

    // RED: Each WhisperModel variant must have a unique filename and a non-empty URL.
    #[test]
    fn whisper_model_file_names_are_unique() {
        let names: Vec<_> = [
            WhisperModel::TinyEn,
            WhisperModel::BaseEn,
            WhisperModel::SmallEn,
        ]
        .iter()
        .map(|m| m.file_name())
        .collect();
        let unique: std::collections::HashSet<_> = names.iter().collect();
        assert_eq!(names.len(), unique.len(), "file names must be unique");
    }

    // RED: Each WhisperModel's download URL must start with https://.
    #[test]
    fn whisper_model_download_urls_are_https() {
        for m in [
            WhisperModel::TinyEn,
            WhisperModel::BaseEn,
            WhisperModel::SmallEn,
        ] {
            assert!(
                m.download_url().starts_with("https://"),
                "url must be https: {}",
                m.download_url()
            );
        }
    }

    // RED: VoiceConfig::default_with_model must build deterministic paths based on home dir.
    #[test]
    fn voice_config_default_paths_contain_cdd_desk() {
        let cfg = VoiceConfig::default_with_model(WhisperModel::BaseEn);
        assert!(
            cfg.models_dir.to_string_lossy().contains("cdd-desk"),
            "models_dir must contain 'cdd-desk'"
        );
        assert!(
            cfg.speakers_dir.to_string_lossy().contains("cdd-desk"),
            "speakers_dir must contain 'cdd-desk'"
        );
    }

    // RED: whisper_model_path must be models_dir / file_name().
    #[test]
    fn voice_config_whisper_model_path_is_joined() {
        let cfg = VoiceConfig::default_with_model(WhisperModel::TinyEn);
        let expected = cfg.models_dir.join("ggml-tiny.en.bin");
        assert_eq!(cfg.whisper_model_path(), expected);
    }

    // RED: silero_vad_path must be models_dir / "silero_vad.onnx".
    #[test]
    fn voice_config_silero_vad_path() {
        let cfg = VoiceConfig::default_with_model(WhisperModel::TinyEn);
        assert_eq!(
            cfg.silero_vad_path(),
            cfg.models_dir.join("silero_vad.onnx")
        );
    }

    // RED: SpeakerProfile roundtrips JSON and preserves embeddings.
    #[test]
    fn speaker_profile_roundtrips_json() {
        let profile = SpeakerProfile {
            id: "abc-123".to_string(),
            name: "Alice".to_string(),
            embeddings: vec![vec![0.1, 0.2, 0.3]],
            enrolled_at: chrono::Utc::now(),
            sample_count: 1,
        };
        let json = serde_json::to_string(&profile).expect("serialize");
        let back: SpeakerProfile = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(back.name, "Alice");
        assert_eq!(back.embeddings.len(), 1);
        assert_eq!(back.embeddings[0].len(), 3);
    }

    // RED: OutputFormat::from_str parses "json" and defaults to Text.
    #[test]
    fn output_format_from_str() {
        assert_eq!(OutputFormat::from_str("json"), OutputFormat::Json);
        assert_eq!(OutputFormat::from_str("text"), OutputFormat::Text);
        assert_eq!(OutputFormat::from_str("anything_else"), OutputFormat::Text);
    }

    // ── Language enum tests (T-L01 … T-L12) ──────────────────────────────────

    // T-L01: from_str recognises all supported codes.
    #[test]
    fn language_from_str_valid() {
        assert_eq!(Language::from_str("en"), Some(Language::English));
        assert_eq!(Language::from_str("nl"), Some(Language::Dutch));
        assert_eq!(Language::from_str("es"), Some(Language::Spanish));
        assert_eq!(Language::from_str("auto"), Some(Language::Auto));
    }

    // T-L02: from_str returns None for unrecognised codes.
    #[test]
    fn language_from_str_unknown_is_none() {
        assert_eq!(Language::from_str("fr"), None);
        assert_eq!(Language::from_str(""), None);
        assert_eq!(Language::from_str("EN"), None); // case-sensitive
    }

    // T-L03: to_whisper_code returns the right ISO code or None for auto.
    #[test]
    fn language_to_whisper_code() {
        assert_eq!(Language::English.to_whisper_code(), Some("en"));
        assert_eq!(Language::Dutch.to_whisper_code(), Some("nl"));
        assert_eq!(Language::Spanish.to_whisper_code(), Some("es"));
        assert_eq!(Language::Auto.to_whisper_code(), None);
    }

    // T-L04: display_name returns a human-readable English string.
    #[test]
    fn language_display_name() {
        assert_eq!(Language::English.display_name(), "English");
        assert_eq!(Language::Dutch.display_name(), "Dutch");
        assert_eq!(Language::Spanish.display_name(), "Spanish");
        assert_eq!(Language::Auto.display_name(), "Auto-detect");
    }

    // T-L05: requires_multilingual_model is false for English, true for others.
    #[test]
    fn language_requires_multilingual_model() {
        assert!(!Language::English.requires_multilingual_model());
        assert!(Language::Dutch.requires_multilingual_model());
        assert!(Language::Spanish.requires_multilingual_model());
        assert!(Language::Auto.requires_multilingual_model());
    }

    // T-L06: Language derives PartialEq and Clone.
    #[test]
    fn language_derives_clone_partialeq() {
        let a = Language::Dutch;
        assert_eq!(a.clone(), Language::Dutch);
        assert_ne!(a, Language::Spanish);
    }

    // ── Multilingual WhisperModel variants (T-L07 … T-L12) ──────────────────

    // T-L07: multilingual variants have distinct file names from .en variants.
    #[test]
    fn whisper_model_multilingual_file_names() {
        assert_eq!(WhisperModel::Tiny.file_name(), "ggml-tiny.bin");
        assert_eq!(WhisperModel::Base.file_name(), "ggml-base.bin");
        assert_eq!(WhisperModel::Small.file_name(), "ggml-small.bin");
        // confirm they differ from the .en variants
        assert_ne!(
            WhisperModel::Tiny.file_name(),
            WhisperModel::TinyEn.file_name()
        );
    }

    // T-L08: multilingual download URLs point to the non-.en HuggingFace blobs.
    #[test]
    fn whisper_model_multilingual_urls_are_https() {
        for m in [WhisperModel::Tiny, WhisperModel::Base, WhisperModel::Small] {
            assert!(
                m.download_url().starts_with("https://"),
                "url must be https: {}",
                m.download_url()
            );
            assert!(
                !m.download_url().contains(".en"),
                "multilingual url must not contain '.en': {}",
                m.download_url()
            );
        }
    }

    // T-L09: is_english_only() distinguishes variant families.
    #[test]
    fn whisper_model_is_english_only() {
        assert!(WhisperModel::TinyEn.is_english_only());
        assert!(WhisperModel::BaseEn.is_english_only());
        assert!(WhisperModel::SmallEn.is_english_only());
        assert!(!WhisperModel::Tiny.is_english_only());
        assert!(!WhisperModel::Base.is_english_only());
        assert!(!WhisperModel::Small.is_english_only());
    }

    // T-L10: as_multilingual() maps .en variants to their multilingual cousins.
    #[test]
    fn whisper_model_as_multilingual() {
        assert_eq!(WhisperModel::TinyEn.as_multilingual(), WhisperModel::Tiny);
        assert_eq!(WhisperModel::BaseEn.as_multilingual(), WhisperModel::Base);
        assert_eq!(WhisperModel::SmallEn.as_multilingual(), WhisperModel::Small);
        // multilingual variants are idempotent
        assert_eq!(WhisperModel::Tiny.as_multilingual(), WhisperModel::Tiny);
        assert_eq!(WhisperModel::Base.as_multilingual(), WhisperModel::Base);
        assert_eq!(WhisperModel::Small.as_multilingual(), WhisperModel::Small);
    }

    // T-L11: all six WhisperModel variants have unique file names.
    #[test]
    fn whisper_model_all_file_names_unique() {
        use std::collections::HashSet;
        let names: Vec<_> = [
            WhisperModel::TinyEn,
            WhisperModel::BaseEn,
            WhisperModel::SmallEn,
            WhisperModel::Tiny,
            WhisperModel::Base,
            WhisperModel::Small,
        ]
        .iter()
        .map(|m| m.file_name())
        .collect();
        let unique: HashSet<_> = names.iter().collect();
        assert_eq!(names.len(), unique.len(), "all file names must be unique");
    }

    // T-L12: WhisperModel::from_str parses the new multilingual names.
    #[test]
    fn whisper_model_from_str_multilingual() {
        assert_eq!(WhisperModel::from_str("tiny"), Some(WhisperModel::Tiny));
        assert_eq!(WhisperModel::from_str("base"), Some(WhisperModel::Base));
        assert_eq!(WhisperModel::from_str("small"), Some(WhisperModel::Small));
        // existing .en names still work
        assert_eq!(
            WhisperModel::from_str("tiny.en"),
            Some(WhisperModel::TinyEn)
        );
    }
}
