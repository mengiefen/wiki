use std::io::{BufRead, BufReader};
use std::sync::{Arc, Mutex};
use tauri::Manager;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};
use tauri_plugin_positioner::{Position, WindowExt};
use tauri_plugin_store::StoreExt;

type ChildHandle = Arc<Mutex<Option<std::process::Child>>>;

/// Open (or focus) the settings window.
#[tauri::command]
fn open_settings(app: tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.show();
        let _ = win.set_focus();
    }
}

/// Core recording toggle — called from both the global shortcut and the frontend.
/// Reads inject settings directly from the store so the shortcut needs no frontend involvement.
/// If already recording, does nothing (voime auto-stops on silence, like the CLI).
fn start_recording(app: &tauri::AppHandle, child_handle: &ChildHandle) {
    use tauri::Emitter;

    let mut guard = child_handle.lock().unwrap();

    // Already recording — ignore (voime handles its own stop on silence)
    if guard.is_some() {
        return;
    }

    // Read inject settings from the persistent store
    let (inject, inject_delay_ms, inject_suffix) = app
        .store("settings.json")
        .map(|store| {
            let inject = store.get("inject")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let delay = store.get("inject_delay_ms")
                .and_then(|v| v.as_u64())
                .unwrap_or(500);
            let suffix = store.get("inject_suffix")
                .and_then(|v| v.as_str().map(|s| s.to_string()))
                .unwrap_or_else(|| " ".to_string());
            (inject, delay, suffix)
        })
        .unwrap_or((false, 500, " ".to_string()));

    // Build voime command — use absolute path since it's not on PATH in app context
    let voime_bin = "/Users/menge/uV/personal/active/wiki/.llm-wiki/voime-main/target/release/voime";
    let mut cmd = std::process::Command::new(voime_bin);
    cmd.args(["--json", "--once"]);
    if inject {
        // Note: voime uses space-separated args, not --flag=value
        cmd.arg("--inject")
            .arg("--inject-delay")
            .arg(inject_delay_ms.to_string())
            .arg("--inject-suffix")
            .arg(&inject_suffix);
    }
    cmd.stdout(std::process::Stdio::piped());
    cmd.stderr(std::process::Stdio::piped());

    match cmd.spawn() {
        Ok(mut child) => {
            let stdout = child.stdout.take();
            let stderr = child.stderr.take();
            *guard = Some(child);
            drop(guard);

            app.emit("voime-status", "recording").unwrap_or_default();

            // Log stderr from voime so errors appear in Tauri console
            if let Some(err_pipe) = stderr {
                std::thread::spawn(move || {
                    let reader = BufReader::new(err_pipe);
                    for line in reader.lines().flatten() {
                        eprintln!("[voime stderr] {line}");
                    }
                });
            }

            let app2 = app.clone();
            let handle2: ChildHandle = child_handle.clone();

            std::thread::spawn(move || {
                if let Some(out) = stdout {
                    let reader = BufReader::new(out);
                    for line in reader.lines().flatten() {
                        app2.emit("voime-utterance", &line).unwrap_or_default();
                    }
                }
                // voime exited naturally (silence detected) — clean up
                let mut g = handle2.lock().unwrap();
                if let Some(mut c) = g.take() {
                    let _ = c.wait();
                }
                app2.emit("voime-status", "idle").unwrap_or_default();
            });
        }
        Err(e) => {
            eprintln!("Failed to spawn voime: {e}");
            app.emit("voime-status", "idle").unwrap_or_default();
        }
    }
}

/// Cancel an in-progress recording immediately (Escape key).
fn cancel_recording(app: &tauri::AppHandle, child_handle: &ChildHandle) {
    use tauri::Emitter;
    let mut guard = child_handle.lock().unwrap();
    if let Some(mut child) = guard.take() {
        let _ = child.kill();
        let _ = child.wait();
        app.emit("voime-status", "idle").unwrap_or_default();
    }
}

/// Tauri command so the frontend can also trigger recording (e.g. a click).
#[tauri::command]
fn toggle_recording(app: tauri::AppHandle, child_handle: tauri::State<ChildHandle>) {
    start_recording(&app, &child_handle);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ChildHandle::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_positioner::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, _event| {
                    let record = Shortcut::new(Some(Modifiers::ALT | Modifiers::CONTROL), Code::Space);
                    let escape = Shortcut::new(None, Code::Escape);

                    if shortcut == &record {
                        // Show pill without stealing focus
                        if let Some(win) = app.get_webview_window("pill") {
                            if !win.is_visible().unwrap_or(true) {
                                let _ = win.move_window(Position::TopCenter);
                                let _ = win.show();
                            }
                        }
                        // Start voime (no-op if already recording)
                        if let Some(child_handle) = app.try_state::<ChildHandle>() {
                            start_recording(app, &child_handle);
                        }
                    } else if shortcut == &escape {
                        // Cancel recording if active, then hide pill
                        if let Some(child_handle) = app.try_state::<ChildHandle>() {
                            cancel_recording(app, &child_handle);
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
        .invoke_handler(tauri::generate_handler![open_settings, toggle_recording])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
