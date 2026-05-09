use tauri::Manager;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};
use tauri_plugin_positioner::{Position, WindowExt};

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello from voime, {}!", name)
}

/// Expand the pill window to show the config panel (460 × 580).
#[tauri::command]
fn expand(window: tauri::WebviewWindow) {
    let _ = window.set_size(tauri::Size::Physical(tauri::PhysicalSize { width: 460, height: 580 }));
    let _ = window.set_resizable(true);
}

/// Collapse the pill window back to the compact size (80 × 22).
#[tauri::command]
fn collapse(window: tauri::WebviewWindow) {
    let _ = window.set_resizable(false);
    let _ = window.set_size(tauri::Size::Physical(tauri::PhysicalSize { width: 80, height: 22 }));
    let _ = window.move_window(Position::TopCenter);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_positioner::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, _event| {
                    let toggle = Shortcut::new(Some(Modifiers::SUPER), Code::Space);
                    if shortcut == &toggle {
                        if let Some(win) = app.get_webview_window("pill") {
                            if win.is_visible().unwrap_or(false) {
                                let _ = win.hide();
                            } else {
                                let _ = win.move_window(Position::TopCenter);
                                let _ = win.show();
                                let _ = win.set_focus();
                            }
                        }
                    }
                })
                .build(),
        )
        .setup(|app| {
            if let Some(win) = app.get_webview_window("pill") {
                let _ = win.move_window(Position::TopCenter);
            }
            let shortcut = Shortcut::new(Some(Modifiers::SUPER), Code::Space);
            app.global_shortcut().register(shortcut)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![greet, expand, collapse])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
