#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! ShiOru on the PC. The app itself is the web app; this part keeps the tray icon, and while the
//! window is closed it is all that runs: the webview and its processes are ended, not hidden. Only
//! the small window (write.rs), once used, stays hidden, to be there at once.

mod ai;
mod backup;
mod write;

use std::sync::Mutex;
use std::time::Duration;

use tauri::ipc::Channel;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::{Color, NewWindowResponse};
use tauri::{AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;
use write::WRITE;

const MAIN: &str = "main";
/// Started by Windows at sign-in: only the tray icon.
const IN_TRAY: &str = "--tray";
/// Saving and the backup take a second or two; a page that hangs is ended after this. A backup cut
/// off here loses nothing: it is made again next time, going on from the attachments already copied.
const LEAVE_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Clone, Copy, PartialEq)]
enum Then {
    Rest,
    Reopen,
    Quit,
}

#[derive(Default)]
struct Window {
    /// How to tell the page that it is about to be ended; none until it has asked to be told.
    page: Option<Channel<()>>,
    /// Being closed: the page is saving, and this comes afterwards.
    leaving: Option<Then>,
    /// Counts the windows, so a late timeout does not end the next one.
    opened: u32,
}

type Shared<'a> = State<'a, Mutex<Window>>;

fn open(app: &AppHandle) {
    let state: Shared = app.state();
    let mut window = state.lock().unwrap();
    if window.leaving.is_some() {
        window.leaving = Some(Then::Reopen);
        return;
    }
    drop(window);
    if let Some(shown) = app.get_webview_window(MAIN) {
        let _ = shown.unminimize();
        let _ = shown.show();
        let _ = shown.set_focus();
        return;
    }
    make(app, MAIN, build);
}

/// Makes a window unless it is there by then. Asked for again while it is being made (a second start,
/// a second press of the key), it would be made twice, and one of the two could not be closed.
fn make(app: &AppHandle, label: &'static str, build: fn(&AppHandle) -> tauri::Result<()>) {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    // A webview made inside an event handler would wait for the event loop it is blocking.
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _making = ONE_AT_A_TIME.lock().unwrap();
        if app.get_webview_window(label).is_some() {
            return;
        }
        if let Err(error) = build(&app) {
            eprintln!("{label} window: {error}");
        }
    });
}

/// What every window of the app has in common; the page looks at the label to know which one it is.
fn page<'a>(app: &'a AppHandle, label: &str) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    let outside = app.clone();
    WebviewWindowBuilder::new(app, label, WebviewUrl::default())
        .background_color(Color(0xf6, 0xf6, 0xf4, 0xff))
        .general_autofill_enabled(false)
        // Files are dropped on the page itself.
        .disable_drag_drop_handler()
        .on_navigation(|url| url.host_str() == Some("tauri.localhost"))
        .on_new_window(move |url, _| {
            if matches!(url.scheme(), "http" | "https") {
                let _ = outside.opener().open_url(url.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        })
}

fn build(app: &AppHandle) -> tauri::Result<()> {
    let shown = page(app, MAIN)
        .title("ShiOru")
        .inner_size(1280.0, 820.0)
        .min_inner_size(800.0, 560.0)
        .center()
        .build()?;
    keep_storage(&shown);
    app.state::<Mutex<Window>>().lock().unwrap().opened += 1;
    Ok(())
}

/// Hides the window at once, lets the page save, then ends it.
fn leave(app: &AppHandle, then: Then) {
    let Some(shown) = app.get_webview_window(MAIN) else {
        if then == Then::Quit {
            app.exit(0);
        }
        return;
    };
    let state: Shared = app.state();
    let mut window = state.lock().unwrap();
    let already = window.leaving.replace(then).is_some();
    let (page, opened) = (window.page.clone(), window.opened);
    drop(window);
    if already {
        return;
    }
    let _ = shown.hide();
    if !page.is_some_and(|page| page.send(()).is_ok()) {
        let _ = shown.destroy();
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(LEAVE_TIMEOUT);
        let state: Shared = app.state();
        let stuck = {
            let window = state.lock().unwrap();
            window.leaving.is_some() && window.opened == opened
        };
        if stuck {
            left(app);
        }
    });
}

#[tauri::command]
fn ready(state: Shared, leave: Channel<()>) {
    state.lock().unwrap().page = Some(leave);
}

/// The page has saved everything.
#[tauri::command]
fn left(app: AppHandle) {
    if let Some(shown) = app.get_webview_window(MAIN) {
        let _ = shown.destroy();
    }
}

/// For the small window when there is nothing yet: what to bring in is asked in the main one.
#[tauri::command]
fn open_main(app: AppHandle, window: WebviewWindow) {
    open(&app);
    let _ = window.destroy();
}

#[tauri::command]
fn main_open(app: AppHandle) -> bool {
    app.get_webview_window(MAIN).is_some()
}

#[tauri::command]
fn open_backup_folder(app: AppHandle) -> Result<(), String> {
    let dir = backup::folder(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// When the disk runs full, a browser may delete the data of sites it has not promised to keep. It
/// makes that promise (`navigator.storage.persist`) only to sites the person trusts, which it tells
/// by the notification permission; nothing in the app sends notifications.
#[cfg(windows)]
fn keep_storage(shown: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Profile4, ICoreWebView2_13, COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS, COREWEBVIEW2_PERMISSION_STATE_ALLOW};
    use webview2_com::SetPermissionStateCompletedHandler;
    use windows_core::{h, Interface};
    let _ = shown.with_webview(|webview| unsafe {
        let done = SetPermissionStateCompletedHandler::create(Box::new(|_| Ok(())));
        let _ = webview
            .controller()
            .CoreWebView2()
            .and_then(|w| w.cast::<ICoreWebView2_13>())
            .and_then(|w| w.Profile())
            .and_then(|p| p.cast::<ICoreWebView2Profile4>())
            .and_then(|p| p.SetPermissionState(COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS, h!("http://tauri.localhost"), COREWEBVIEW2_PERMISSION_STATE_ALLOW, &done));
    });
}

#[cfg(not(windows))]
fn keep_storage(_: &tauri::WebviewWindow) {}

/// A window out of sight gives back the memory it can do without.
#[cfg(windows)]
fn use_less_memory(shown: &WebviewWindow, less: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL};
    use windows_core::Interface;
    let _ = shown.with_webview(move |webview| unsafe {
        let level = if less { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
        let controller = webview.controller();
        // Hiding a window does not tell its page, as minimising does.
        let _ = controller.SetIsVisible(!less);
        // Older WebView2 runtimes lack it; nothing is lost then.
        let _ = controller.CoreWebView2().and_then(|w| w.cast::<ICoreWebView2_19>()).and_then(|w| w.SetMemoryUsageTargetLevel(level));
    });
}

#[cfg(not(windows))]
fn use_less_memory(_: &WebviewWindow, _: bool) {}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let autostart = app.autolaunch();
    let start = CheckMenuItem::with_id(app, "start", "Windowsの起動時に常駐する", true, autostart.is_enabled().unwrap_or(false), None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, "open", "ShiOruを開く", true, None::<&str>)?,
            &MenuItem::with_id(app, "write", "小さな窓で書く", true, None::<&str>)?,
            &start,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "quit", "終了", true, None::<&str>)?,
        ],
    )?;
    TrayIconBuilder::new()
        .icon(app.default_window_icon().expect("bundled icon").clone())
        .tooltip("ShiOru")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open" => open(app),
            "write" => write::toggle(app),
            "quit" => leave(app, Then::Quit),
            "start" => {
                let autostart = app.autolaunch();
                let _ = if start.is_checked().unwrap_or(false) { autostart.enable() } else { autostart.disable() };
                // Shows what Windows really has, should the change have been refused.
                let _ = start.set_checked(autostart.is_enabled().unwrap_or(false));
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                open(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        // First, so a second start ends before it touches anything; two apps must not share the data.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| open(app)))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::Builder::new().args([IN_TRAY]).build())
        .plugin(tauri_plugin_window_state::Builder::new().with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED).build())
        .plugin(write::plugin())
        .manage(Mutex::new(Window::default()))
        .manage(ai::Running::default())
        .invoke_handler(tauri::generate_handler![
            ready,
            left,
            open_main,
            main_open,
            open_backup_folder,
            backup::backup_folder,
            backup::backup_list,
            backup::backup_attachments,
            backup::backup_write_attachment,
            backup::backup_write_list,
            backup::backup_write,
            backup::backup_read,
            backup::backup_read_attachment,
            ai::ai_request,
            ai::ai_cancel,
            write::write_key,
            write::set_write_key,
            write::show_write,
            write::close_write,
        ])
        .setup(|app| {
            tray(app.handle())?;
            write::listen(app.handle());
            if !std::env::args().any(|arg| arg == IN_TRAY) {
                open(app.handle());
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("ShiOru could not start")
        .run(|app, event| match event {
            RunEvent::WindowEvent { label, event: WindowEvent::CloseRequested { api, .. }, .. } => {
                api.prevent_close();
                if label == MAIN {
                    leave(app, Then::Rest);
                } else if let Some(shown) = app.get_webview_window(WRITE) {
                    write::hide(&shown);
                }
            }
            RunEvent::WindowEvent { label, event: WindowEvent::Resized(_), .. } if label == MAIN => {
                let Some(shown) = app.get_webview_window(MAIN) else { return };
                if let Ok(minimized) = shown.is_minimized() {
                    use_less_memory(&shown, minimized);
                }
            }
            RunEvent::WindowEvent { label, event: WindowEvent::Destroyed, .. } if label == MAIN => {
                let state: Shared = app.state();
                let then = {
                    let mut window = state.lock().unwrap();
                    window.page = None;
                    window.leaving.take()
                };
                match then {
                    Some(Then::Reopen) => open(app),
                    Some(Then::Quit) => app.exit(0),
                    _ => {}
                }
            }
            // Without a window the app rests in the tray; only 終了 ends it.
            RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
            _ => {}
        });
}
