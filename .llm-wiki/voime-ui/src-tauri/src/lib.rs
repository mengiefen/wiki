use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::Manager;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};
use tauri_plugin_positioner::{Position, WindowExt};
use tauri_plugin_store::StoreExt;

type RecordingFlag = Arc<AtomicBool>;

// ── Commands ──────────────────────────────────────────────────────────────────

#[tauri::command]
fn open_settings(app: tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[tauri::command]
fn start_recording_cmd(app: tauri::AppHandle, flag: tauri::State<RecordingFlag>) {
    start_recording(&app, &flag);
}

// ── Recording ─────────────────────────────────────────────────────────────────

/// Emit status to all windows and keep the atomic flag consistent.
fn emit(app: &tauri::AppHandle, s: &str) {
    use tauri::Emitter;
    app.emit("voime-status", s).unwrap_or_default();
}

/// Spawn the recording pipeline on a background thread.
///
/// State machine (mirrors tui.rs TuiEvent sequence):
///   load model + open mic   (no UI change yet — still idle)
///   VAD detects first speech → emit "recording"
///   silence ≥ 2.5 s         → emit "transcribing"
///   Whisper done             → emit "voime-utterance" + "idle"
fn start_recording(app: &tauri::AppHandle, flag: &RecordingFlag) {
    if flag
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return; // already recording
    }

    let (inject, inject_delay_ms, inject_suffix) = app
        .store("settings.json")
        .map(|store| {
            let inject = store.get("inject").and_then(|v| v.as_bool()).unwrap_or(false);
            let delay = store.get("inject_delay_ms").and_then(|v| v.as_u64()).unwrap_or(500);
            let suffix = store
                .get("inject_suffix")
                .and_then(|v| v.as_str().map(String::from))
                .unwrap_or_else(|| " ".to_string());
            (inject, delay, suffix)
        })
        .unwrap_or((false, 500, " ".to_string()));

    let app2 = app.clone();
    let flag2 = Arc::clone(flag);

    std::thread::spawn(move || {
        use voime::{
            audio_capture::{AudioSource, CaptureConfig, CaptureError, CpalAudioSource},
            transcribe::{TranscribeRequest, Transcriber, WhisperTranscriber},
            types::{VoiceConfig, WhisperModel},
            vad::{SherpaVad, VadEvent, VadProcessor},
        };

        let config = VoiceConfig::default_with_model(WhisperModel::TinyEn);

        // Load model silently — pill stays idle until mic is actually listening
        let txr = match suppress_stderr(|| WhisperTranscriber::new(&config.whisper_model_path())) {
            Ok(t) => t,
            Err(e) => {
                eprintln!("[voime-ui] model load failed: {e}");
                flag2.store(false, Ordering::SeqCst);
                emit(&app2, "idle");
                return;
            }
        };

        let mut source = match CpalAudioSource::open(CaptureConfig::default()) {
            Ok(s) => s,
            Err(e) => {
                eprintln!("[voime-ui] mic open failed: {e}");
                flag2.store(false, Ordering::SeqCst);
                emit(&app2, "idle");
                return;
            }
        };

        let vad = match SherpaVad::new(&config.silero_vad_path(), 16_000) {
            Ok(v) => v,
            Err(e) => {
                eprintln!("[voime-ui] VAD init failed: {e}");
                flag2.store(false, Ordering::SeqCst);
                emit(&app2, "idle");
                return;
            }
        };

        // ── Capture loop (mirrors tui.rs TuiEvent::Recording / Transcribing) ──
        const VAD_END_SECS: f64 = 2.5;
        const MAX_SAMPLES: usize = 16_000 * 300; // 5-min cap
        // Pre-roll: keep ~0.8 s of audio before VAD fires so the first word
        // is never clipped. 16_000 samples/s × 0.8 s = 12_800.
        const PREROLL_SAMPLES: usize = 16_000 * 8 / 10;

        let mut buf: Vec<f32> = Vec::new();
        // Ring buffer for the pre-speech lookback window.
        let mut preroll: std::collections::VecDeque<f32> =
            std::collections::VecDeque::with_capacity(PREROLL_SAMPLES * 2);
        let mut spoke = false;
        let mut emitted_recording = false;
        let mut last_vad_at: Option<std::time::Instant> = None;

        // Tell the pill we're listening (mic is open)
        emit(&app2, "listening");

        while flag2.load(Ordering::SeqCst) {
            if buf.len() >= MAX_SAMPLES {
                break;
            }
            let window = match source.next_window() {
                Ok(w) => w,
                Err(CaptureError::EndOfStream) => break,
                Err(e) => { eprintln!("[voime-ui] capture: {e}"); break; }
            };
            let is_speech = matches!(
                vad.process_window(&window),
                VadEvent::Speech | VadEvent::SpeechStart
            );
            if is_speech {
                if !emitted_recording {
                    // Prepend the pre-roll buffer so the first word isn't cut.
                    buf.extend(preroll.iter().copied());
                    preroll.clear();
                    emit(&app2, "recording"); // first speech detected
                    emitted_recording = true;
                }
                spoke = true;
                last_vad_at = Some(std::time::Instant::now());
            }
            if spoke {
                buf.extend_from_slice(&window);
                if last_vad_at.map_or(VAD_END_SECS + 1.0, |t| t.elapsed().as_secs_f64())
                    >= VAD_END_SECS
                {
                    break;
                }
            } else {
                // Not yet speaking — fill the pre-roll ring, dropping oldest.
                preroll.extend(window.iter().copied());
                while preroll.len() > PREROLL_SAMPLES {
                    preroll.pop_front();
                }
            }
        }

        flag2.store(false, Ordering::SeqCst);

        if spoke && !buf.is_empty() {
            emit(&app2, "transcribing");

            let req = TranscribeRequest { samples: buf, sample_rate: 16_000 };
            match suppress_stderr(|| txr.transcribe(&req)) {
                Ok(r) => {
                    let full = r.full_text();
                    let text = full.trim();
                    if !text.is_empty() {
                        let ts = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .unwrap_or_default()
                            .as_millis() as u64;

                        use tauri::Emitter;
                        let payload = serde_json::json!({
                            "transcript": text,
                            "duration_ms": r.duration_ms,
                            "timestamp_ms": ts,
                            "segments": r.segments.iter().map(|s| serde_json::json!({
                                "text": s.text,
                                "start_ms": s.start_ms,
                                "end_ms": s.end_ms,
                                "confidence": s.confidence,
                            })).collect::<Vec<_>>(),
                        });
                        app2.emit("voime-utterance", payload.to_string()).unwrap_or_default();

                        if let Ok(store) = app2.store("history.json") {
                            store.set(ts.to_string(), serde_json::json!({
                                "text": text,
                                "duration_ms": r.duration_ms,
                                "timestamp_ms": ts,
                            }));
                            let _ = store.save();
                        }

                        if inject {
                            // enigo uses Carbon APIs (TSMGetInputSourceProperty)
                            // which must run on the main thread — dispatch there.
                            let text_owned = text.to_string();
                            let suffix_owned = inject_suffix.clone();
                            let _ = app2.run_on_main_thread(move || {
                                do_inject(&text_owned, &suffix_owned, inject_delay_ms);
                            });
                        }
                    }
                }
                Err(e) => eprintln!("[voime-ui] transcribe error: {e}"),
            }
        }

        emit(&app2, "idle");
    });
}

fn cancel_recording(app: &tauri::AppHandle, flag: &RecordingFlag) {
    if flag
        .compare_exchange(true, false, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
    {
        emit(app, "idle");
    }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

fn do_inject(text: &str, suffix: &str, delay_ms: u64) {
    use arboard::Clipboard;
    use enigo::{Direction::{Click, Press, Release}, Enigo, Key, Keyboard, Settings};

    let payload = format!("{text}{suffix}");
    let mut cb = match Clipboard::new() {
        Ok(c) => c,
        Err(e) => { eprintln!("[voime-ui] clipboard: {e}"); return; }
    };
    if let Err(e) = cb.set_text(payload) {
        eprintln!("[voime-ui] clipboard set: {e}"); return;
    }
    if delay_ms > 0 {
        std::thread::sleep(std::time::Duration::from_millis(delay_ms));
    }
    let mut enigo = match Enigo::new(&Settings::default()) {
        Ok(e) => e,
        Err(e) => { eprintln!("[voime-ui] enigo: {e}"); return; }
    };
    let _ = enigo.key(Key::Meta, Press);
    let _ = enigo.key(Key::Unicode('v'), Click);
    let _ = enigo.key(Key::Meta, Release);
}

fn suppress_stderr<F, T>(f: F) -> T
where F: FnOnce() -> T
{
    unsafe {
        let null = libc::open(b"/dev/null\0".as_ptr() as *const libc::c_char, libc::O_WRONLY);
        if null < 0 { return f(); }
        let saved = libc::dup(2);
        libc::dup2(null, 2);
        libc::close(null);
        let result = f();
        if saved >= 0 { libc::dup2(saved, 2); libc::close(saved); }
        result
    }
}

// ── Entry point ───────────────────────────────────────────────────────────────

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(RecordingFlag::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_positioner::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, _event| {
                    let record = Shortcut::new(
                        Some(Modifiers::ALT | Modifiers::CONTROL),
                        Code::Space,
                    );
                    let escape = Shortcut::new(None, Code::Escape);

                    if shortcut == &record {
                        if let Some(win) = app.get_webview_window("pill") {
                            if !win.is_visible().unwrap_or(true) {
                                let _ = win.move_window(Position::TopCenter);
                                let _ = win.show();
                            }
                        }
                        if let Some(flag) = app.try_state::<RecordingFlag>() {
                            start_recording(app, &flag);
                        }
                    } else if shortcut == &escape {
                        if let Some(flag) = app.try_state::<RecordingFlag>() {
                            cancel_recording(app, &flag);
                        }
                        if let Some(win) = app.get_webview_window("pill") {
                            let _ = win.hide();
                        }
                    }
                })
                .build(),
        )
        .setup(|app| {
            if let Some(win) = app.get_webview_window("pill") {
                let _ = win.move_window(Position::TopCenter);
            }
            let record = Shortcut::new(Some(Modifiers::ALT | Modifiers::CONTROL), Code::Space);
            let escape = Shortcut::new(None, Code::Escape);
            app.global_shortcut().register(record)?;
            app.global_shortcut().register(escape)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![open_settings, start_recording_cmd])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
