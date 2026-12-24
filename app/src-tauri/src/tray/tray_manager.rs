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
const MARGIN_RIGHT_LOGICAL: f64 = 14.0;
const TASKBAR_OFFSET_LOGICAL: f64 = 58.0;

/// Encapsulates System Tray creation, context menu actions, and flyout popover positioning.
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

    /// Toggles visibility and focus of the compact popover window without resetting user drag position.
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

    /// Anchors the window initially near the bottom-right corner above the taskbar, clamping to monitor bounds.
    pub fn position_near_taskbar<R: Runtime>(window: &WebviewWindow<R>) {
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

        let margin_x = (MARGIN_RIGHT_LOGICAL * scale).round() as i32;
        let taskbar_y = (TASKBAR_OFFSET_LOGICAL * scale).round() as i32;
        let max_avail_h = (mon_size.height as i32 - taskbar_y - (20.0 * scale).round() as i32).max(580);

        let (win_w, raw_h) = window
            .outer_size()
            .map(|sz| (sz.width as i32, sz.height as i32))
            .unwrap_or(((560.0 * scale) as i32, (840.0 * scale) as i32));

        let win_h = raw_h.min(max_avail_h);
        if win_h < raw_h {
            let _ = window.set_size(tauri::PhysicalSize::new(win_w as u32, win_h as u32));
        }

        let x = (mon_pos.x + mon_size.width as i32 - win_w - margin_x).max(mon_pos.x);
        let y = (mon_pos.y + mon_size.height as i32 - win_h - taskbar_y).max(mon_pos.y);

        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
}

/// Generates a crisp 32x32 RGBA 3-bar equalizer tray icon without requiring external image files.
fn build_equalizer_tray_icon() -> Image<'static> {
    const SIZE: usize = 32;
    let mut rgba = vec![0u8; SIZE * SIZE * 4];

    // Three equalizer bars: (x_start..x_end, y_top..y_bottom)
    let bars = [(5..10, 12..27), (13..18, 6..27), (21..26, 15..27)];
    let accent = [0x38u8, 0xBDu8, 0xF8u8, 0xFFu8];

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
