/// Configuration for the audio capture session.
#[derive(Debug, Clone)]
pub struct CaptureConfig {
    /// Sample rate in Hz (default: 16000).
    pub sample_rate: u32,
    /// Number of channels (default: 1 — mono).
    pub channels: u16,
    /// Window size in milliseconds (default: 32ms → 512 samples @ 16kHz).
    pub window_ms: u32,
    /// Optional input device name. `None` → system default.
    pub device_name: Option<String>,
}

impl Default for CaptureConfig {
    fn default() -> Self {
        Self {
            sample_rate: 16000,
            channels: 1,
            window_ms: 32,
            device_name: None,
        }
    }
}

impl CaptureConfig {
    /// Number of samples per window: `sample_rate * window_ms / 1000`.
    pub fn window_size_samples(&self) -> usize {
        (self.sample_rate as usize * self.window_ms as usize) / 1000
    }
}

/// Errors from audio capture.
#[derive(Debug)]
pub enum CaptureError {
    /// No more audio; the source has been exhausted (file or test stub).
    EndOfStream,
    /// Platform or device error (cpal).
    DeviceError(String),
}

impl std::fmt::Display for CaptureError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::EndOfStream => write!(f, "end of audio stream"),
            Self::DeviceError(msg) => write!(f, "audio device error: {msg}"),
        }
    }
}

impl std::error::Error for CaptureError {}

/// Port: any source of mono f32 PCM audio windows.
///
/// Implemented by `CpalAudioSource` (mic) and mock sources in tests.
pub trait AudioSource: Send {
    /// Return the next window of mono f32 PCM samples.
    fn next_window(&mut self) -> Result<Vec<f32>, CaptureError>;
    fn sample_rate(&self) -> u32;
    fn channels(&self) -> u16;
}

// ── cpal microphone source (compiled out during unit tests) ─────────────────

/// Returns the names of all available input devices.
#[cfg(not(test))]
pub fn list_input_device_names() -> Vec<String> {
    use cpal::traits::{DeviceTrait, HostTrait};
    let host = cpal::default_host();
    host.input_devices()
        .map(|devs| {
            devs.filter_map(|d| d.description().ok().map(|desc| desc.name().to_string()))
                .collect()
        })
        .unwrap_or_default()
}

/// Test stub — always returns an empty list.
#[cfg(test)]
pub fn list_input_device_names() -> Vec<String> {
    vec![]
}

/// Captures microphone audio via cpal, downsizes to mono f32 16kHz windows.
#[cfg(not(test))]
pub struct CpalAudioSource {
    receiver: std::sync::mpsc::Receiver<Vec<f32>>,
    _stream: cpal::Stream,
    config: CaptureConfig,
}

#[cfg(not(test))]
impl CpalAudioSource {
    /// Open the specified (or default) input device.
    ///
    /// Uses the device's native sample rate (e.g. 48 kHz on macOS) and
    /// decimates to 16 kHz before yielding windows, so callers always see
    /// 16 kHz mono f32 audio regardless of hardware.
    pub fn open(config: CaptureConfig) -> anyhow::Result<Self> {
        use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
        use cpal::StreamConfig;

        let host = cpal::default_host();
        let device = if let Some(ref name) = config.device_name {
            host.input_devices()?
                .find(|d| {
                    d.description()
                        .ok()
                        .as_ref()
                        .map(|desc| desc.name())
                        == Some(name.as_str())
                })
                .ok_or_else(|| anyhow::anyhow!("input device not found: {name}"))?
        } else {
            host.default_input_device()
                .ok_or_else(|| anyhow::anyhow!("no default input device"))?
        };

        // Query native config — avoids "unsupported configuration" errors.
        let native = device
            .default_input_config()
            .map_err(|e| anyhow::anyhow!("default_input_config: {e}"))?;

        let native_rate = native.sample_rate(); // e.g. 48_000
        let native_channels = native.channels(); // e.g. 1

        let stream_config = StreamConfig {
            channels: native_channels,
            sample_rate: native_rate,
            buffer_size: cpal::BufferSize::Default,
        };

        const TARGET_RATE: u32 = 16_000;
        // Decimate ratio: collect `ratio` native samples → emit 1 target sample.
        // Works exactly for 48k→16k (ratio=3), and approximately for other rates.
        let ratio = (native_rate / TARGET_RATE).max(1) as usize;
        let window_size = (TARGET_RATE / 1000 * 32) as usize; // 32 ms @ 16 kHz = 512

        let (tx, rx) = std::sync::mpsc::sync_channel::<Vec<f32>>(64);
        // Native-rate accumulator shared across callback invocations.
        let mut native_buf: Vec<f32> = Vec::with_capacity(window_size * ratio * 2);
        // Downsampled output buffer.
        let mut out_buf: Vec<f32> = Vec::with_capacity(window_size * 2);

        let stream = device.build_input_stream(
            &stream_config,
            move |data: &[f32], _: &cpal::InputCallbackInfo| {
                // Mix to mono if stereo.
                if native_channels == 1 {
                    native_buf.extend_from_slice(data);
                } else {
                    for chunk in data.chunks(native_channels as usize) {
                        let mono = chunk.iter().sum::<f32>() / chunk.len() as f32;
                        native_buf.push(mono);
                    }
                }

                // Decimate native_buf → out_buf.
                while native_buf.len() >= ratio {
                    let sample = native_buf[..ratio].iter().sum::<f32>() / ratio as f32;
                    native_buf.drain(..ratio);
                    out_buf.push(sample);
                }

                // Emit complete 16kHz windows.
                while out_buf.len() >= window_size {
                    let window: Vec<f32> = out_buf.drain(..window_size).collect();
                    let _ = tx.try_send(window);
                }
            },
            move |err| eprintln!("cpal stream error: {err}"),
            None,
        )?;

        stream.play()?;

        // Store config with TARGET_RATE so callers see 16 kHz.
        let config = CaptureConfig {
            sample_rate: TARGET_RATE,
            channels: 1,
            window_ms: 32,
            device_name: config.device_name.clone(),
        };
        Ok(Self {
            receiver: rx,
            _stream: stream,
            config,
        })
    }
}

#[cfg(not(test))]
impl AudioSource for CpalAudioSource {
    fn next_window(&mut self) -> Result<Vec<f32>, CaptureError> {
        self.receiver.recv().map_err(|_| CaptureError::EndOfStream)
    }

    fn sample_rate(&self) -> u32 {
        self.config.sample_rate
    }
    fn channels(&self) -> u16 {
        self.config.channels
    }
}
