use std::sync::Arc;

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, PhysicalPosition, Runtime, WebviewWindow};

use crate::audio::WasapiPassthroughEngine;

const TRAY_ID: &str = "eqwinmusic-tray";
const MENU_TOGGLE_ID: &str = "toggle";
const MENU_QUIT_ID: &str = "quit";
const MAIN_WINDOW_LABEL: &str = "main";
const MARGIN_LOGICAL: f64 = 24.0;
const TASKBAR_OFFSET_LOGICAL: f64 = 58.0;

/// Encapsulates System Tray creation, context menu actions, and desktop window placement.
pub struct TrayManager;

impl TrayManager {
    /// Registers the eqWinMusic tray icon and window toggle handlers on the Tauri runtime.
    pub fn install<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
        let toggle_item =
            MenuItem::with_id(app, MENU_TOGGLE_ID, "Show / Hide eqWinMusic", true, None::<&str>)?;
        let quit_item = MenuItem::with_id(app, MENU_QUIT_ID, "Quit eqWinMusic", true, None::<&str>)?;
        let menu = Menu::with_items(app, &[&toggle_item, &quit_item])?;

        let tray_icon = app
            .default_window_icon()
            .map(|img| Image::new_owned(img.rgba().to_vec(), img.width(), img.height()))
            .unwrap_or_else(build_equalizer_tray_icon);

        TrayIconBuilder::with_id(TRAY_ID)
            .icon(tray_icon)
            .tooltip("eqWinMusic — System Equalizer & Studio Rack")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(|app_handle, event| match event.id.as_ref() {
                MENU_TOGGLE_ID => Self::toggle_popover(app_handle),
                MENU_QUIT_ID => {
                    if let Some(engine) = app_handle.try_state::<Arc<WasapiPassthroughEngine>>() {
                        let _ = engine.stop();
                    }
                    app_handle.exit(0);
                }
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

    /// Brings the existing main window to the foreground (restoring from Tray or minimized state).
    pub fn show_and_focus<R: Runtime>(app: &AppHandle<R>) {
        if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }

    /// Toggles visibility and focus of the main window, restoring it if minimized.
    pub fn toggle_popover<R: Runtime>(app: &AppHandle<R>) {
        if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
            let visible = window.is_visible().unwrap_or(false);
            let minimized = window.is_minimized().unwrap_or(false);
            if visible && !minimized {
                let _ = window.hide();
            } else {
                Self::show_and_focus(app);
            }
        }
    }

    /// Clamps initial window dimensions to monitor bounds and centers it cleanly on screen.
    pub fn clamp_and_center<R: Runtime>(window: &WebviewWindow<R>) {
        let monitor = window
            .current_monitor()
            .ok()
            .flatten()
            .or_else(|| window.primary_monitor().ok().flatten());

        let Some(monitor) = monitor else {
            return;
        };

        let scale = monitor.scale_factor();
        let mon_pos = monitor.position();
        let mon_size = monitor.size();

        let margin = (MARGIN_LOGICAL * scale).round() as i32;
        let taskbar_y = (TASKBAR_OFFSET_LOGICAL * scale).round() as i32;
        let max_avail_w = (mon_size.width as i32 - margin * 2).max(480);
        let max_avail_h = (mon_size.height as i32 - taskbar_y - margin).max(600);

        let (raw_w, raw_h) = window
            .outer_size()
            .map(|sz| (sz.width as i32, sz.height as i32))
            .unwrap_or(((1120.0 * scale) as i32, (860.0 * scale) as i32));

        let win_w = raw_w.min(max_avail_w);
        let win_h = raw_h.min(max_avail_h);
        if win_w < raw_w || win_h < raw_h {
            let _ = window.set_size(tauri::PhysicalSize::new(win_w as u32, win_h as u32));
        }

        let x = mon_pos.x + ((mon_size.width as i32 - win_w) / 2).max(0);
        let y = mon_pos.y + ((mon_size.height as i32 - taskbar_y - win_h) / 2).max(0);
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
}

/// Generates a crisp 32x32 RGBA 3-bar equalizer tray icon without requiring external image files.
fn build_equalizer_tray_icon() -> Image<'static> {
    const SIZE: usize = 32;
    let mut rgba = vec![0u8; SIZE * SIZE * 4];

    // Three equalizer bars in Warm Studio Brass (#D9A441) as fallback if default window icon is unavailable
    let bars = [(5..10, 12..27), (13..18, 6..27), (21..26, 15..27)];
    let accent = [0xD9u8, 0xA4u8, 0x41u8, 0xFFu8];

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
