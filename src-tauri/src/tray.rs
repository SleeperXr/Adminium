//! System tray icon and context menu configuration.

use tauri::Manager;

/// Initializes the system tray menu and event handler for the application.
pub fn setup_app_tray(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let toggle = tauri::menu::MenuItem::with_id(app, "toggle", "Öffnen", true, None::<&str>)?;
    let quit = tauri::menu::MenuItem::with_id(app, "quit", "Beenden", true, None::<&str>)?;
    let menu = tauri::menu::Menu::with_items(app, &[&toggle, &quit])?;

    let mut tray_builder = tauri::tray::TrayIconBuilder::new();
    if let Some(icon) = app.default_window_icon().cloned() {
        tray_builder = tray_builder.icon(icon);
    }
    let _tray = tray_builder
        .title("Adminium")
        .tooltip("Adminium — Klicken zum Öffnen")
        .menu(&menu)
        .on_tray_icon_event(|tray, event| {
            if let tauri::tray::TrayIconEvent::Click {
                button: tauri::tray::MouseButton::Left,
                button_state: tauri::tray::MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(window) = app.get_webview_window("main") {
                    let is_visible = window.is_visible().unwrap_or(false);
                    if is_visible {
                        let _ = window.hide();
                    } else {
                        let _ = window.show();
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    }
                }
            }
        })
        .build(app)?;

    Ok(())
}
