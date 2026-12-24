use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Runtime};

const TRAY_ID: &str = "eqwinmusic-tray";
const MENU_TOGGLE_ID: &str = "toggle";
const MENU_QUIT_ID: &str = "quit";
const MAIN_WINDOW_LABEL: &str = "main";

/// Encapsulates System Tray creation, context menu actions, and popover toggling.
pub struct TrayManager;

impl TrayManager {
    /// Registers the eqWinMusic tray icon and popover toggle handlers on the Tauri runtime.
    pub fn install<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
        let toggle_item =
            MenuItem::with_id(app, MENU_TOGGLE_ID, "Show / Hide eqWinMusic", true, None::<&str>)?;
        let quit_item = MenuItem::with_id(app, MENU_QUIT_ID, "Quit", true, None::<&str>)?;
        let menu = Menu::with_items(app, &[&toggle_item, &quit_item])?;

        TrayIconBuilder::with_id(TRAY_ID)
            .icon(build_equalizer_tray_icon())
            .tooltip("eqWinMusic — System Equalizer & Mixer")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(|app_handle, event| match event.id.as_ref() {
                MENU_TOGGLE_ID => Self::toggle_popover(app_handle),
                MENU_QUIT_ID => app_handle.exit(0),
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    Self::toggle_popover(tray.app_handle());
                }
            })
            .build(app)?;

        Ok(())
    }

    /// Toggles visibility and focus of the compact popover window.
    pub fn toggle_popover<R: Runtime>(app: &AppHandle<R>) {
        if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
            let visible = window.is_visible().unwrap_or(false);
            if visible {
                let _ = window.hide();
            } else {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
    }
}

/// Generates a crisp 32x32 RGBA 3-bar equalizer tray icon without requiring external image files.
fn build_equalizer_tray_icon() -> Image<'static> {
    const SIZE: usize = 32;
    let mut rgba = vec![0u8; SIZE * SIZE * 4];

    // Three equalizer bars: (x_start..x_end, y_top..y_bottom)
    let bars = [(5..10, 12..27), (13..18, 6..27), (21..26, 15..27)];
    let accent = [0x38u8, 0xBDu8, 0xF8u8, 0xFFu8]; // Crisp cyan-blue accent

    for (x_range, y_range) in bars {
        for y in y_range {
            for x in x_range.clone() {
                let idx = (y * SIZE + x) * 4;
                rgba[idx..idx + 4].copy_from_slice(&accent);
            }
        }
    }

    Image::new_owned(rgba, SIZE as u32, SIZE as u32)
}
