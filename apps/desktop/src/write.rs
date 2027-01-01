//! The small window for writing a thought down, brought up by one key over whatever is being used.
//! Once opened it is only hidden, so the next time it is there at once.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Manager, State, WebviewWindow, Wry};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const WRITE: &str = "write";
const DEFAULT_KEY: &str = "F1";

#[derive(Clone, Serialize)]
pub struct WriteKey {
    /// As the web page names keys: `F1`, `Ctrl+Alt+KeyN`.
    key: String,
    /// Why the key does not work now, for the settings to show.
    error: Option<String>,
}

pub fn plugin() -> TauriPlugin<Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _, event| {
            if event.state == ShortcutState::Pressed {
                toggle(app);
            }
        })
        .build()
}

fn key_file(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map(|dir| dir.join("write-key")).map_err(|e| e.to_string())
}

/// The key is taken from every app, so one that types something must come with Ctrl or Alt.
fn parse(key: &str) -> Result<Shortcut, String> {
    let (held, last) = key.rsplit_once('+').unwrap_or(("", key));
    let function = last.strip_prefix('F').is_some_and(|n| n.parse::<u8>().is_ok());
    if !function && !held.split('+').any(|k| matches!(k, "Ctrl" | "Alt")) {
        return Err("文字のキーは、CtrlかAltと一緒に押してください。".into());
    }
    key.parse().map_err(|_| "このキーは使えません。".into())
}

fn register(app: &AppHandle, shortcut: Shortcut) -> Result<(), String> {
    app.global_shortcut().register(shortcut).map_err(|_| "ほかのアプリが使っているキーです。別のキーを選んでください。".into())
}

pub fn listen(app: &AppHandle) {
    let saved = key_file(app).ok().and_then(|file| std::fs::read_to_string(file).ok());
    let key = saved.unwrap_or_else(|| DEFAULT_KEY.into());
    let error = parse(&key).and_then(|shortcut| register(app, shortcut)).err();
    app.manage(Mutex::new(WriteKey { key, error }));
}

#[tauri::command]
pub fn write_key(state: State<Mutex<WriteKey>>) -> WriteKey {
    state.lock().unwrap().clone()
}

#[tauri::command]
pub fn set_write_key(app: AppHandle, state: State<Mutex<WriteKey>>, key: String) -> Result<WriteKey, String> {
    let shortcut = parse(&key)?;
    let mut current = state.lock().unwrap();
    if current.key != key || current.error.is_some() {
        register(&app, shortcut)?;
        if let (None, Ok(before)) = (&current.error, parse(&current.key)) {
            let _ = app.global_shortcut().unregister(before);
        }
        *current = WriteKey { key, error: None };
    }
    let file = key_file(&app)?;
    let saved = std::fs::create_dir_all(file.parent().unwrap()).and_then(|_| std::fs::write(&file, &current.key));
    saved.map_err(|e| format!("キーは変わりましたが、次の起動まで覚えておけません（{e}）。"))?;
    Ok(current.clone())
}

/// The key also puts the window away again; what was typed is kept.
pub fn toggle(app: &AppHandle) {
    let Some(shown) = app.get_webview_window(WRITE) else {
        crate::make(app, WRITE, build);
        return;
    };
    if in_front(&shown) {
        hide(&shown);
    } else {
        show(&shown);
    }
}

/// Asked of Windows itself: `is_focused` stays false once the window has been left and come back to.
#[cfg(windows)]
fn in_front(shown: &WebviewWindow) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
    shown.hwnd().is_ok_and(|hwnd| hwnd == unsafe { GetForegroundWindow() })
}

#[cfg(not(windows))]
fn in_front(shown: &WebviewWindow) -> bool {
    shown.is_focused().unwrap_or(false)
}

/// Made out of sight; the page shows it once it can be typed in.
fn build(app: &AppHandle) -> tauri::Result<()> {
    crate::page(app, WRITE)
        .title("ShiOru に書く")
        .inner_size(460.0, 240.0)
        .min_inner_size(320.0, 180.0)
        .center()
        .always_on_top(true)
        .skip_taskbar(true)
        .minimizable(false)
        .maximizable(false)
        .visible(false)
        .build()?;
    Ok(())
}

fn show(shown: &WebviewWindow) {
    crate::use_less_memory(shown, false);
    let _ = shown.show();
    let _ = shown.set_focus();
}

#[tauri::command]
pub fn show_write(window: WebviewWindow) {
    show(&window);
}

pub fn hide(shown: &WebviewWindow) {
    let _ = shown.hide();
    crate::use_less_memory(shown, true);
}

#[tauri::command]
pub fn close_write(window: WebviewWindow) {
    hide(&window);
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn a_key_that_types_needs_ctrl_or_alt() {
        for ok in ["F1", "F12", "Shift+F2", "Ctrl+Alt+KeyN", "Alt+Space", "Ctrl+Digit1"] {
            assert!(parse(ok).is_ok(), "{ok}");
        }
        for bad in ["KeyN", "Shift+KeyN", "Space", "Enter", "", "F", "F99", "Ctrl+Nothing", "Ctrl"] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }
}
