use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Runtime};

use crate::audio::endpoint_volume::{EndpointVolumeController, WasapiEndpointVolume};
use crate::audio::passthrough_engine::WasapiPassthroughEngine;
use crate::domain::error::EqWinResult;
use crate::domain::models::MasterVolumeDto;

/// Tauri event emitted whenever hardware/keyboard/taskbar master volume or mute changes.
pub const MASTER_VOLUME_CHANGED_EVENT: &str = "eqwin://master-volume-changed";

const VOLUME_EPSILON: f32 = 0.004;
const SYNC_POLL_INTERVAL: Duration = Duration::from_millis(40);

/// Decorator over `WasapiEndpointVolume` that targets the active physical render endpoint
/// whenever the WASAPI Pass-Through engine is running, while keeping the virtual default
/// Windows endpoint (`CABLE Input`) mirrored in lockstep.
pub struct RoutedEndpointVolume {
    base: Arc<WasapiEndpointVolume>,
    passthrough: Arc<WasapiPassthroughEngine>,
}

impl RoutedEndpointVolume {
    pub fn new(
        base: Arc<WasapiEndpointVolume>,
        passthrough: Arc<WasapiPassthroughEngine>,
    ) -> Self {
        Self { base, passthrough }
    }

    fn active_physical_render_id(&self) -> Option<String> {
        let status = self.passthrough.status();
        if status.active {
            status.render_device_id
        } else {
            None
        }
    }
}

impl EndpointVolumeController for RoutedEndpointVolume {
    fn get_master_volume(&self) -> EqWinResult<MasterVolumeDto> {
        if let Some(render_id) = self.active_physical_render_id() {
            if let Ok(vol) = self.base.get_device_volume(&render_id) {
                self.passthrough.update_master_volume(vol.level);
                return Ok(vol);
            }
        }
        let vol = self.base.get_master_volume()?;
        self.passthrough.update_master_volume(vol.level);
        Ok(vol)
    }

    fn set_master_volume(&self, level: f32) -> EqWinResult<()> {
        let clamped = level.clamp(0.0, 1.0);
        self.passthrough.update_master_volume(clamped);
        if let Some(render_id) = self.active_physical_render_id() {
            self.base.set_device_volume(&render_id, clamped)?;
            // Mirror to default Windows endpoint (CABLE Input) so the taskbar volume icon stays synced.
            let _ = self.base.set_master_volume(clamped);
            return Ok(());
        }
        self.base.set_master_volume(clamped)
    }

    fn set_master_mute(&self, muted: bool) -> EqWinResult<()> {
        if let Some(render_id) = self.active_physical_render_id() {
            self.base.set_device_mute(&render_id, muted)?;
            let _ = self.base.set_master_mute(muted);
            return Ok(());
        }
        self.base.set_master_mute(muted)
    }
}

/// Pure bidirectional volume diffing logic shared by `VolumeSyncService` and unit tests.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum VolumeSyncAction {
    None,
    ApplyToPhysical(MasterVolumeDto),
    ApplyToVirtual(MasterVolumeDto),
}

pub fn decide_sync_action(
    last_synced: MasterVolumeDto,
    virtual_now: MasterVolumeDto,
    physical_now: MasterVolumeDto,
) -> VolumeSyncAction {
    let virtual_changed = (virtual_now.level - last_synced.level).abs() > VOLUME_EPSILON
        || virtual_now.muted != last_synced.muted;
    let physical_changed = (physical_now.level - last_synced.level).abs() > VOLUME_EPSILON
        || physical_now.muted != last_synced.muted;

    if virtual_changed {
        VolumeSyncAction::ApplyToPhysical(virtual_now)
    } else if physical_changed {
        VolumeSyncAction::ApplyToVirtual(physical_now)
    } else {
        VolumeSyncAction::None
    }
}

/// Background service that mirrors Windows keyboard/taskbar volume changes on `CABLE Input`
/// directly onto the active physical speakers (e.g. Sony HT-S40R), and mirrors hardware
/// AVRCP remote volume changes back to Windows and the eqWinMusic UI.
pub struct VolumeSyncService {
    endpoint_volume: Arc<WasapiEndpointVolume>,
    passthrough: Arc<WasapiPassthroughEngine>,
    running: Arc<AtomicBool>,
}

impl VolumeSyncService {
    pub fn new(
        endpoint_volume: Arc<WasapiEndpointVolume>,
        passthrough: Arc<WasapiPassthroughEngine>,
    ) -> Self {
        Self {
            endpoint_volume,
            passthrough,
            running: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn start<R: Runtime>(&self, app_handle: AppHandle<R>) {
        if self
            .running
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }

        let volume = Arc::clone(&self.endpoint_volume);
        let passthrough = Arc::clone(&self.passthrough);
        let running = Arc::clone(&self.running);

        let _ = thread::Builder::new()
            .name("eqwin-volume-sync".to_string())
            .spawn(move || {
                let mut active_render_id: Option<String> = None;
                let mut last_synced: Option<MasterVolumeDto> = None;

                while running.load(Ordering::Acquire) {
                    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        let status = passthrough.status();
                        let next_render_id = if status.active {
                            status.render_device_id
                        } else {
                            None
                        };

                        if let Some(render_id) = next_render_id {
                            if active_render_id.as_deref() != Some(render_id.as_str()) {
                                // Initial attach: align CABLE Input to current physical speaker level so volume never jumps.
                                if let Ok(phys) = volume.get_device_volume(&render_id) {
                                    let _ = volume.set_master_volume(phys.level);
                                    let _ = volume.set_master_mute(phys.muted);
                                    passthrough.update_master_volume(phys.level);
                                    last_synced = Some(phys);
                                    let _ = app_handle.emit(MASTER_VOLUME_CHANGED_EVENT, phys);
                                }
                                active_render_id = Some(render_id);
                            } else if let (Ok(virt), Ok(phys)) = (
                                volume.get_master_volume(),
                                volume.get_device_volume(&render_id),
                            ) {
                                let baseline = last_synced.unwrap_or(phys);
                                match decide_sync_action(baseline, virt, phys) {
                                    VolumeSyncAction::ApplyToPhysical(target) => {
                                        let _ = volume.set_device_volume(&render_id, target.level);
                                        let _ = volume.set_device_mute(&render_id, target.muted);
                                        passthrough.update_master_volume(target.level);
                                        last_synced = Some(target);
                                        let _ = app_handle.emit(MASTER_VOLUME_CHANGED_EVENT, target);
                                    }
                                    VolumeSyncAction::ApplyToVirtual(target) => {
                                        let _ = volume.set_master_volume(target.level);
                                        let _ = volume.set_master_mute(target.muted);
                                        passthrough.update_master_volume(target.level);
                                        last_synced = Some(target);
                                        let _ = app_handle.emit(MASTER_VOLUME_CHANGED_EVENT, target);
                                    }
                                    VolumeSyncAction::None => {}
                                }
                            }
                        } else {
                            active_render_id = None;
                            last_synced = None;
                        }
                    }));

                    thread::sleep(SYNC_POLL_INTERVAL);
                }
            });
    }

    pub fn stop(&self) {
        self.running.store(false, Ordering::Release);
    }
}

impl Drop for VolumeSyncService {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mirrors_keyboard_change_on_virtual_cable_to_physical_speakers() {
        let base = MasterVolumeDto {
            level: 0.50,
            muted: false,
        };
        let virt = MasterVolumeDto {
            level: 0.64,
            muted: false,
        };
        let phys = base;

        assert_eq!(
            decide_sync_action(base, virt, phys),
            VolumeSyncAction::ApplyToPhysical(virt)
        );
    }

    #[test]
    fn mirrors_physical_remote_change_back_to_windows_taskbar() {
        let base = MasterVolumeDto {
            level: 0.50,
            muted: false,
        };
        let virt = base;
        let phys = MasterVolumeDto {
            level: 0.35,
            muted: true,
        };

        assert_eq!(
            decide_sync_action(base, virt, phys),
            VolumeSyncAction::ApplyToVirtual(phys)
        );
    }

    #[test]
    fn ignores_tiny_float_jitter_within_epsilon() {
        let base = MasterVolumeDto {
            level: 0.500,
            muted: false,
        };
        let virt = MasterVolumeDto {
            level: 0.501,
            muted: false,
        };
        let phys = MasterVolumeDto {
            level: 0.499,
            muted: false,
        };

        assert_eq!(decide_sync_action(base, virt, phys), VolumeSyncAction::None);
    }
}
