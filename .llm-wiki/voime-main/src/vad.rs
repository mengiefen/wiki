/// Events emitted by a VAD processor for each audio window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VadEvent {
    /// First window above energy threshold — speech just started.
    SpeechStart,
    /// Ongoing speech window.
    Speech,
    /// Silence after speech has persisted long enough — speech ended.
    SpeechEnd,
    /// Silent window while not in a speech segment.
    Silence,
}

/// Port: implemented by `SilenceGate` (energy-based) and optionally by a
/// `SherpaVad` wrapper that delegates to sherpa-onnx Silero VAD.
pub trait VadProcessor: Send + Sync {
    fn process_window(&self, samples: &[f32]) -> VadEvent;
}

/// Energy-based silence gate — no ML model required.
///
/// Transitions:
///   silent  + energy > threshold  → SpeechStart  (enter speaking)
///   speaking + energy > threshold  → Speech       (stay speaking)
///   speaking + energy ≤ threshold  → Speech / SpeechEnd (after silence_ms)
///   silent  + energy ≤ threshold  → Silence
pub struct SilenceGate {
    /// Number of silent samples accumulated since speech ended.
    silent_samples: u64,
    /// Number of samples that constitute `silence_ms` at `sample_rate`.
    silence_threshold_samples: u64,
    /// Current speaking state.
    speaking: bool,
    /// Sample rate in Hz (stored for potential future use).
    #[allow(dead_code)]
    sample_rate: u32,
}

impl SilenceGate {
    /// Create a new gate with `silence_ms` silence-to-stop and `sample_rate` Hz.
    pub fn new(silence_ms: u64, sample_rate: u32) -> Self {
        let silence_threshold_samples = silence_ms * sample_rate as u64 / 1000;
        Self {
            silent_samples: 0,
            silence_threshold_samples,
            speaking: false,
            sample_rate,
        }
    }

    /// Returns `true` if the gate is currently in a speech segment.
    pub fn is_speaking(&self) -> bool {
        self.speaking
    }

    /// Process one window of `samples` with the given energy `threshold`.
    ///
    /// `threshold` is the minimum RMS energy to be considered speech.
    pub fn push_window(&mut self, samples: &[f32], threshold: f32) -> VadEvent {
        let rms = rms_energy(samples);
        let is_speech = rms > threshold;

        if is_speech {
            self.silent_samples = 0;
            if !self.speaking {
                self.speaking = true;
                VadEvent::SpeechStart
            } else {
                VadEvent::Speech
            }
        } else {
            // Silent window
            if self.speaking {
                self.silent_samples += samples.len() as u64;
                if self.silent_samples >= self.silence_threshold_samples {
                    self.speaking = false;
                    self.silent_samples = 0;
                    VadEvent::SpeechEnd
                } else {
                    VadEvent::Speech
                }
            } else {
                VadEvent::Silence
            }
        }
    }
}

/// RMS energy of a PCM window.
fn rms_energy(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let mean_sq = samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32;
    mean_sq.sqrt()
}

// ── sherpa-rs Silero VAD wrapper (compiled out during unit tests) ─────────

#[cfg(not(test))]
use libc;

/// Wraps sherpa-rs `SileroVad` and implements `VadProcessor`.
#[cfg(not(test))]
pub struct SherpaVad {
    inner: std::sync::Mutex<sherpa_rs::silero_vad::SileroVad>,
}

#[cfg(not(test))]
impl SherpaVad {
    /// Create from a path to `silero_vad.onnx`.
    pub fn new(model_path: &std::path::Path, sample_rate: i32) -> anyhow::Result<Self> {
        use sherpa_rs::silero_vad::{SileroVad, SileroVadConfig};

        let config = SileroVadConfig {
            model: model_path.to_str().unwrap_or_default().to_string(),
            threshold: 0.5,
            min_silence_duration: 0.5,
            min_speech_duration: 0.1,
            window_size: 512,
            max_speech_duration: 60.0,
            sample_rate: sample_rate as u32,
            num_threads: Some(1),
            provider: None,
            debug: false,
        };

        // Buffer 5 minutes of audio — prevents circular-buffer overflow warnings
        // from sherpa-onnx when recording long sessions.
        let vad = SileroVad::new(config, 300.0)
            .map_err(|e| anyhow::anyhow!("failed to create sherpa-rs VAD: {e}"))?;

        Ok(Self {
            inner: std::sync::Mutex::new(vad),
        })
    }
}

#[cfg(not(test))]
impl VadProcessor for SherpaVad {
    fn process_window(&self, samples: &[f32]) -> VadEvent {
        let mut vad = self.inner.lock().expect("vad lock");
        // suppress_stderr: sherpa-onnx prints circular-buffer resize warnings
        // directly to fd 2; suppress them to keep TUI display clean.
        suppress_stderr_fd2(|| vad.accept_waveform(samples.to_vec()));
        if vad.is_speech() {
            VadEvent::Speech
        } else {
            VadEvent::Silence
        }
    }
}

/// Redirect fd 2 → /dev/null for the duration of `f`.
/// The circular-buffer overflow message from sherpa-onnx's C++ runtime is
/// harmless (data is preserved via auto-resize) but corrupts TUI output.
#[cfg(not(test))]
fn suppress_stderr_fd2<F: FnOnce() -> R, R>(f: F) -> R {
    unsafe {
        let null = libc::open(
            b"/dev/null\0".as_ptr() as *const libc::c_char,
            libc::O_WRONLY,
        );
        if null < 0 {
            return f();
        }
        let saved = libc::dup(2);
        libc::dup2(null, 2);
        libc::close(null);
        let result = f();
        if saved >= 0 {
            libc::dup2(saved, 2);
            libc::close(saved);
        }
        result
    }
}
