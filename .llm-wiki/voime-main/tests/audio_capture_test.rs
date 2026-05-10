/// audio_capture tests — trait boundary and buffer logic.
/// No hardware required; tests use MockAudioSource.
#[cfg(test)]
mod audio_capture_tests {
    use voime::audio_capture::{AudioSource, CaptureConfig, CaptureError};

    // ── CaptureConfig ───────────────────────────────────────────────────────

    // RED: default CaptureConfig must use 16000 Hz mono.
    #[test]
    fn capture_config_default_is_16k_mono() {
        let cfg = CaptureConfig::default();
        assert_eq!(cfg.sample_rate, 16000);
        assert_eq!(cfg.channels, 1);
    }

    // RED: window_size_samples must equal sample_rate * window_ms / 1000.
    #[test]
    fn capture_config_window_size_samples() {
        let cfg = CaptureConfig {
            sample_rate: 16000,
            channels: 1,
            window_ms: 32,
            device_name: None,
        };
        assert_eq!(cfg.window_size_samples(), 512);
    }

    // ── Mock AudioSource ────────────────────────────────────────────────────

    /// Yields a fixed sequence of windows, then signals EndOfStream.
    struct MockAudioSource {
        windows: Vec<Vec<f32>>,
        idx: usize,
    }

    impl MockAudioSource {
        fn new(windows: Vec<Vec<f32>>) -> Self {
            Self { windows, idx: 0 }
        }
    }

    impl AudioSource for MockAudioSource {
        fn next_window(&mut self) -> Result<Vec<f32>, CaptureError> {
            if self.idx < self.windows.len() {
                let w = self.windows[self.idx].clone();
                self.idx += 1;
                Ok(w)
            } else {
                Err(CaptureError::EndOfStream)
            }
        }

        fn sample_rate(&self) -> u32 {
            16000
        }
        fn channels(&self) -> u16 {
            1
        }
    }

    // RED: MockAudioSource yields windows in order, then EndOfStream.
    #[test]
    fn mock_source_yields_windows_then_eos() {
        let windows = vec![vec![0.1f32; 512], vec![0.2f32; 512]];
        let mut src = MockAudioSource::new(windows.clone());

        let w0 = src.next_window().unwrap();
        assert_eq!(w0[0], 0.1);

        let w1 = src.next_window().unwrap();
        assert_eq!(w1[0], 0.2);

        let err = src.next_window().unwrap_err();
        assert!(matches!(err, CaptureError::EndOfStream));
    }

    // RED: sample_rate and channels accessors match MockAudioSource values.
    #[test]
    fn mock_source_reports_correct_config() {
        let src = MockAudioSource::new(vec![]);
        assert_eq!(src.sample_rate(), 16000);
        assert_eq!(src.channels(), 1);
    }

    // RED: CaptureError::EndOfStream is distinct from CaptureError::DeviceError.
    #[test]
    fn capture_error_variants_are_distinct() {
        let eos = CaptureError::EndOfStream;
        let dev = CaptureError::DeviceError("no device".to_string());
        assert!(matches!(eos, CaptureError::EndOfStream));
        assert!(matches!(dev, CaptureError::DeviceError(_)));
    }
}
