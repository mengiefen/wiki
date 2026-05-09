/// vad tests — trait boundary and pure VAD window logic.
/// No audio hardware required.
#[cfg(test)]
mod vad_tests {
    use cdd_voice::vad::{SilenceGate, VadEvent, VadProcessor};

    // ── SilenceGate (pure logic) ────────────────────────────────────────────

    // RED: SilenceGate starts in silence state.
    #[test]
    fn silence_gate_starts_silent() {
        let gate = SilenceGate::new(1500, 16000);
        assert!(!gate.is_speaking());
    }

    // RED: SilenceGate transitions to speaking after receiving above-threshold energy.
    #[test]
    fn silence_gate_activates_on_speech() {
        let mut gate = SilenceGate::new(1500, 16000);
        // Push a window of samples with high energy (all 1.0)
        let speech = vec![1.0f32; 512];
        let event = gate.push_window(&speech, 0.02);
        assert_eq!(event, VadEvent::SpeechStart);
        assert!(gate.is_speaking());
    }

    // RED: SilenceGate stays speaking before silence_ms elapsed.
    #[test]
    fn silence_gate_stays_speaking_before_timeout() {
        let mut gate = SilenceGate::new(1500, 16000);
        let speech = vec![1.0f32; 512];
        gate.push_window(&speech, 0.02);

        // One window of silence — less than 1500 ms
        let silence = vec![0.0f32; 512];
        let event = gate.push_window(&silence, 0.02);
        assert_eq!(event, VadEvent::Speech);
        assert!(gate.is_speaking());
    }

    // RED: SilenceGate emits SpeechEnd after silence_ms of silence post-speech.
    #[test]
    fn silence_gate_ends_speech_after_silence_timeout() {
        // 100ms silence threshold, 16000 Hz sample rate
        let mut gate = SilenceGate::new(100, 16000);
        let speech = vec![1.0f32; 512];
        gate.push_window(&speech, 0.02);

        // Push enough silence windows to exceed 100ms (1600 samples @ 16kHz)
        let silence = vec![0.0f32; 512];
        let mut last_event = VadEvent::Speech;
        for _ in 0..50 {
            last_event = gate.push_window(&silence, 0.02);
            if last_event == VadEvent::SpeechEnd {
                break;
            }
        }
        assert_eq!(last_event, VadEvent::SpeechEnd);
        assert!(!gate.is_speaking());
    }

    // RED: SilenceGate emits Silence for a silent window when already silent.
    #[test]
    fn silence_gate_silence_event_when_idle() {
        let mut gate = SilenceGate::new(1500, 16000);
        let silence = vec![0.0f32; 512];
        let event = gate.push_window(&silence, 0.02);
        assert_eq!(event, VadEvent::Silence);
    }

    // RED: SilenceGate resets after SpeechEnd — accepts new speech start.
    #[test]
    fn silence_gate_resets_after_speech_end() {
        let mut gate = SilenceGate::new(50, 16000);
        let speech = vec![1.0f32; 512];
        let silence = vec![0.0f32; 512];

        gate.push_window(&speech, 0.02);
        for _ in 0..20 {
            if gate.push_window(&silence, 0.02) == VadEvent::SpeechEnd {
                break;
            }
        }
        assert!(!gate.is_speaking());

        // Should be able to detect speech again
        let event = gate.push_window(&speech, 0.02);
        assert_eq!(event, VadEvent::SpeechStart);
    }

    // ── VadProcessor trait boundary ─────────────────────────────────────────

    // RED: a mock VadProcessor can be used in pipeline tests.
    struct MockVad {
        pub events: Vec<VadEvent>,
        idx: std::sync::atomic::AtomicUsize,
    }

    impl MockVad {
        fn new(events: Vec<VadEvent>) -> Self {
            Self {
                events,
                idx: std::sync::atomic::AtomicUsize::new(0),
            }
        }
    }

    impl VadProcessor for MockVad {
        fn process_window(&self, _samples: &[f32]) -> VadEvent {
            let i = self.idx.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            self.events.get(i).copied().unwrap_or(VadEvent::Silence)
        }
    }

    #[test]
    fn mock_vad_returns_scripted_events() {
        let mock = MockVad::new(vec![
            VadEvent::SpeechStart,
            VadEvent::Speech,
            VadEvent::SpeechEnd,
        ]);
        assert_eq!(mock.process_window(&[]), VadEvent::SpeechStart);
        assert_eq!(mock.process_window(&[]), VadEvent::Speech);
        assert_eq!(mock.process_window(&[]), VadEvent::SpeechEnd);
        assert_eq!(mock.process_window(&[]), VadEvent::Silence); // past end
    }
}
