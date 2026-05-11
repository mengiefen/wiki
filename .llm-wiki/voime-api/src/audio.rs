//! Audio decoding helpers for the `POST /transcribe` endpoint.
//!
//! Accepts WAV files via multipart upload and returns mono f32 PCM at 16 kHz.
//! The server requires 16 kHz input; stereo is down-mixed to mono automatically.
//! Other sample rates return a descriptive error.

use anyhow::{bail, Context, Result};

/// Decode a WAV byte buffer into mono f32 PCM samples at 16 kHz.
///
/// # Errors
/// - Sample rate ≠ 16 000 Hz → descriptive error with the actual rate.
/// - Bit depth not in {8, 16, 24, 32} → error.
/// - Corrupted or truncated WAV → hound parse error.
pub fn wav_to_pcm(data: &[u8]) -> Result<Vec<f32>> {
    let cursor = std::io::Cursor::new(data);
    let mut reader = hound::WavReader::new(cursor).context("invalid WAV file")?;
    let spec = reader.spec();

    if spec.sample_rate != 16_000 {
        bail!(
            "WAV sample rate must be 16 000 Hz; got {} Hz. \
             Resample before uploading.",
            spec.sample_rate
        );
    }

    let channels = spec.channels as usize;

    // Read every sample as f32 regardless of the source bit depth.
    let samples_f32: Vec<f32> = match spec.sample_format {
        hound::SampleFormat::Float => reader
            .samples::<f32>()
            .collect::<hound::Result<Vec<_>>>()
            .context("reading f32 WAV samples")?,

        hound::SampleFormat::Int => {
            let max = match spec.bits_per_sample {
                8  => i8::MAX  as f32,
                16 => i16::MAX as f32,
                24 => 8_388_607_f32,   // 2^23 - 1
                32 => i32::MAX as f32,
                bps => bail!("unsupported bit depth: {bps}"),
            };
            reader
                .samples::<i32>()
                .collect::<hound::Result<Vec<_>>>()
                .context("reading i32 WAV samples")?
                .into_iter()
                .map(|s| s as f32 / max)
                .collect()
        }
    };

    // Down-mix to mono by averaging channels.
    if channels == 1 {
        return Ok(samples_f32);
    }
    let mono: Vec<f32> = samples_f32
        .chunks(channels)
        .map(|frame| frame.iter().sum::<f32>() / channels as f32)
        .collect();
    Ok(mono)
}

/// Convert a raw byte buffer of little-endian f32 samples (as sent by WS clients)
/// into a `Vec<f32>`.  Truncates any trailing incomplete 4-byte chunk.
pub fn le_bytes_to_f32(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes(b.try_into().unwrap()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    // ── Helpers ───────────────────────────────────────────────────────────────

    fn make_wav(sample_rate: u32, channels: u16, samples: &[i16]) -> Vec<u8> {
        let spec = hound::WavSpec {
            channels,
            sample_rate,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut buf = std::io::Cursor::new(Vec::new());
        let mut writer = hound::WavWriter::new(&mut buf, spec).unwrap();
        for s in samples {
            writer.write_sample(*s).unwrap();
        }
        writer.finalize().unwrap();
        buf.into_inner()
    }

    // ── wav_to_pcm ────────────────────────────────────────────────────────────

    #[test]
    fn wav_to_pcm_wrong_rate_errors() {
        let wav = make_wav(44_100, 1, &[0i16; 10]);
        let err = wav_to_pcm(&wav).unwrap_err();
        assert!(err.to_string().contains("16 000"), "unexpected: {err}");
    }

    #[test]
    fn wav_to_pcm_mono_returns_same_length() {
        let samples = vec![0i16, 1000, -1000, i16::MAX, i16::MIN];
        let wav = make_wav(16_000, 1, &samples);
        let pcm = wav_to_pcm(&wav).unwrap();
        assert_eq!(pcm.len(), samples.len());
    }

    #[test]
    fn wav_to_pcm_stereo_downmix_to_mono() {
        // Two stereo frames: (1000, -1000) and (2000, -2000) → mean 0 each.
        let wav = make_wav(16_000, 2, &[1000i16, -1000, 2000, -2000]);
        let pcm = wav_to_pcm(&wav).unwrap();
        assert_eq!(pcm.len(), 2);
        assert!(pcm[0].abs() < 1e-6, "frame 0 should be ~0, got {}", pcm[0]);
        assert!(pcm[1].abs() < 1e-6, "frame 1 should be ~0, got {}", pcm[1]);
    }

    #[test]
    fn wav_to_pcm_invalid_bytes_errors() {
        assert!(wav_to_pcm(b"not a wav file").is_err());
    }

    // ── le_bytes_to_f32 ───────────────────────────────────────────────────────

    #[test]
    fn le_bytes_empty_returns_empty() {
        assert_eq!(le_bytes_to_f32(&[]), Vec::<f32>::new());
    }

    #[test]
    fn le_bytes_one_sample_roundtrip() {
        let val: f32 = 0.5;
        let result = le_bytes_to_f32(&val.to_le_bytes());
        assert_eq!(result.len(), 1);
        assert!((result[0] - val).abs() < 1e-7);
    }

    #[test]
    fn le_bytes_trailing_partial_chunk_ignored() {
        let val: f32 = 1.0;
        let mut bytes = val.to_le_bytes().to_vec();
        bytes.push(0xFF); // one extra byte — incomplete second sample
        let result = le_bytes_to_f32(&bytes);
        assert_eq!(result.len(), 1); // only the complete sample is decoded
    }
}
