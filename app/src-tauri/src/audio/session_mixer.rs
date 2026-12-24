use crate::domain::error::EqWinResult;
use crate::domain::models::AppSessionDto;

/// Interface for inspecting and controlling per-application WASAPI audio sessions.
pub trait AppSessionMixer: Send + Sync {
    /// Lists all active and inactive non-expired audio sessions on the default output device.
    fn list_sessions(&self) -> EqWinResult<Vec<AppSessionDto>>;

    /// Sets a session's scalar master volume in `[0.0, 1.0]`.
    fn set_session_volume(&self, session_id: &str, volume: f32) -> EqWinResult<()>;

    /// Sets a session's mute flag.
    fn set_session_mute(&self, session_id: &str, muted: bool) -> EqWinResult<()>;
}

/// Native Windows Core Audio session mixer built on `IAudioSessionManager2`.
#[derive(Debug, Default)]
pub struct WasapiSessionMixer;

impl WasapiSessionMixer {
    pub fn new() -> Self {
        Self
    }
}

/// Formats a clean human-readable app label from WASAPI metadata and executable name.
pub fn format_session_display_name(
    raw_display_name: &str,
    process_name: &str,
    is_system_sounds: bool,
) -> String {
    if is_system_sounds {
        return "System Sounds".to_string();
    }

    let trimmed = raw_display_name.trim();
    if !trimmed.is_empty() && !trimmed.starts_with('@') {
        return trimmed.to_string();
    }

    let stem = process_name
        .strip_suffix(".exe")
        .or_else(|| process_name.strip_suffix(".EXE"))
        .unwrap_or(process_name)
        .trim();

    if stem.is_empty() {
        return "Application".to_string();
    }

    let mut chars = stem.chars();
    match chars.next() {
        Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
        None => "Application".to_string(),
    }
}

/// Returns `true` if a WASAPI audio session belongs to the running eqWinMusic process itself.
pub fn is_self_process_session(pid: u32, is_system_sounds: bool) -> bool {
    !is_system_sounds && pid == std::process::id()
}

#[cfg(windows)]
mod imp {
    use windows::core::Interface;
    use windows::Win32::Foundation::{BOOL, S_OK};
    use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
    use windows::Win32::Media::Audio::{
        eConsole, eRender, AudioSessionStateActive, AudioSessionStateExpired, IAudioSessionControl,
        IAudioSessionControl2, IAudioSessionEnumerator, IAudioSessionManager2,
        IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};

    use crate::audio::com_guard::{lookup_process_name, CoTaskMemString, ComApartmentGuard};
    use crate::audio::session_mixer::{
        format_session_display_name, is_self_process_session, AppSessionMixer, WasapiSessionMixer,
    };
    use crate::domain::error::{EqWinError, EqWinResult};
    use crate::domain::models::AppSessionDto;

    impl AppSessionMixer for WasapiSessionMixer {
        fn list_sessions(&self) -> EqWinResult<Vec<AppSessionDto>> {
            let _com = ComApartmentGuard::enter()?;
            let enumerator = open_session_enumerator()?;
            let count = unsafe { enumerator.GetCount() }.map_err(|err| {
                EqWinError::AudioBackend(format!("Failed to count audio sessions: {err}"))
            })?;

            let mut sessions = Vec::with_capacity(count as usize);
            for index in 0..count {
                if let Ok(control) = unsafe { enumerator.GetSession(index) } {
                    if let Some(dto) = inspect_session(&control) {
                        sessions.push(dto);
                    }
                }
            }

            sessions.sort_by(|a, b| {
                b.is_active
                    .cmp(&a.is_active)
                    .then_with(|| a.is_system_sounds.cmp(&b.is_system_sounds))
                    .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            });

            Ok(sessions)
        }

        fn set_session_volume(&self, session_id: &str, volume: f32) -> EqWinResult<()> {
            if !volume.is_finite() {
                return Err(EqWinError::Validation(
                    "Session volume must be a finite number".to_string(),
                ));
            }
            let clamped = volume.clamp(0.0, 1.0);

            with_session_volume(session_id, |simple_volume| {
                unsafe { simple_volume.SetMasterVolume(clamped, std::ptr::null()) }.map_err(|err| {
                    EqWinError::AudioBackend(format!(
                        "Failed to set volume for session '{session_id}': {err}"
                    ))
                })
            })
        }

        fn set_session_mute(&self, session_id: &str, muted: bool) -> EqWinResult<()> {
            with_session_volume(session_id, |simple_volume| {
                unsafe { simple_volume.SetMute(BOOL::from(muted), std::ptr::null()) }.map_err(
                    |err| {
                        EqWinError::AudioBackend(format!(
                            "Failed to set mute for session '{session_id}': {err}"
                        ))
                    },
                )
            })
        }
    }

    fn open_session_enumerator() -> EqWinResult<IAudioSessionEnumerator> {
        let device_enum: IMMDeviceEnumerator =
            unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.map_err(|err| {
                EqWinError::AudioBackend(format!("Failed to create MMDeviceEnumerator: {err}"))
            })?;

        let device = unsafe { device_enum.GetDefaultAudioEndpoint(eRender, eConsole) }.map_err(
            |err| {
                EqWinError::DeviceNotFound(format!("No default playback device available: {err}"))
            },
        )?;

        let manager: IAudioSessionManager2 =
            unsafe { device.Activate(CLSCTX_ALL, None) }.map_err(|err| {
                EqWinError::AudioBackend(format!("Failed to activate IAudioSessionManager2: {err}"))
            })?;

        unsafe { manager.GetSessionEnumerator() }.map_err(|err| {
            EqWinError::AudioBackend(format!("Failed to obtain IAudioSessionEnumerator: {err}"))
        })
    }

    fn with_session_volume<F>(session_id: &str, action: F) -> EqWinResult<()>
    where
        F: FnOnce(&ISimpleAudioVolume) -> EqWinResult<()>,
    {
        let _com = ComApartmentGuard::enter()?;
        let enumerator = open_session_enumerator()?;
        let count = unsafe { enumerator.GetCount() }.map_err(|err| {
            EqWinError::AudioBackend(format!("Failed to count audio sessions: {err}"))
        })?;

        for index in 0..count {
            let Ok(control) = (unsafe { enumerator.GetSession(index) }) else {
                continue;
            };
            let Ok(control2) = control.cast::<IAudioSessionControl2>() else {
                continue;
            };

            let id = extract_session_id(&control2);
            if id == session_id {
                let simple_vol: ISimpleAudioVolume = control.cast().map_err(|err| {
                    EqWinError::AudioBackend(format!(
                        "Session '{session_id}' does not expose ISimpleAudioVolume: {err}"
                    ))
                })?;
                return action(&simple_vol);
            }
        }

        Err(EqWinError::SessionNotFound(session_id.to_string()))
    }

    fn extract_session_id(control2: &IAudioSessionControl2) -> String {
        let is_system_sounds = unsafe { control2.IsSystemSoundsSession() } == S_OK;
        if let Ok(raw_id) = unsafe { control2.GetSessionInstanceIdentifier() } {
            let id = CoTaskMemString::from_raw(raw_id).to_string_lossy();
            if !id.trim().is_empty() {
                return id;
            }
        }

        if is_system_sounds {
            "system-sounds".to_string()
        } else {
            let pid = unsafe { control2.GetProcessId() }.unwrap_or(0);
            format!("pid-{pid}")
        }
    }

    fn inspect_session(control: &IAudioSessionControl) -> Option<AppSessionDto> {
        let state = unsafe { control.GetState() }.ok()?;
        if state == AudioSessionStateExpired {
            return None;
        }

        let control2: IAudioSessionControl2 = control.cast().ok()?;
        let simple_volume: ISimpleAudioVolume = control.cast().ok()?;

        let is_system_sounds = unsafe { control2.IsSystemSoundsSession() } == S_OK;
        let pid = unsafe { control2.GetProcessId() }.unwrap_or(0);
        if is_self_process_session(pid, is_system_sounds) {
            return None;
        }
        let id = extract_session_id(&control2);

        let raw_display_name = unsafe { control.GetDisplayName() }
            .map(|raw| CoTaskMemString::from_raw(raw).to_string_lossy())
            .unwrap_or_default();

        let process_name = if is_system_sounds {
            "System Sounds".to_string()
        } else {
            lookup_process_name(pid).unwrap_or_else(|| format!("PID {pid}"))
        };

        let name = format_session_display_name(&raw_display_name, &process_name, is_system_sounds);
        let volume = unsafe { simple_volume.GetMasterVolume() }
            .unwrap_or(1.0)
            .clamp(0.0, 1.0);
        let muted = unsafe { simple_volume.GetMute() }
            .map(|flag| flag.as_bool())
            .unwrap_or(false);

        let peak_level = control
            .cast::<IAudioMeterInformation>()
            .ok()
            .and_then(|meter| unsafe { meter.GetPeakValue() }.ok())
            .unwrap_or(0.0)
            .clamp(0.0, 1.0);

        Some(AppSessionDto {
            id,
            pid,
            name,
            process_name,
            volume,
            muted,
            peak_level,
            is_active: state == AudioSessionStateActive,
            is_system_sounds,
        })
    }
}

#[cfg(not(windows))]
impl AppSessionMixer for WasapiSessionMixer {
    fn list_sessions(&self) -> EqWinResult<Vec<AppSessionDto>> {
        Ok(Vec::new())
    }

    fn set_session_volume(&self, session_id: &str, _volume: f32) -> EqWinResult<()> {
        Err(crate::domain::error::EqWinError::SessionNotFound(
            session_id.to_string(),
        ))
    }

    fn set_session_mute(&self, session_id: &str, _muted: bool) -> EqWinResult<()> {
        Err(crate::domain::error::EqWinError::SessionNotFound(
            session_id.to_string(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::{format_session_display_name, is_self_process_session};

    #[test]
    fn filters_own_process_pid_from_app_mixer() {
        let my_pid = std::process::id();
        assert!(is_self_process_session(my_pid, false));
        assert!(!is_self_process_session(my_pid, true));
        assert!(!is_self_process_session(my_pid.wrapping_add(1), false));
    }

    #[test]
    fn formats_display_names_from_wasapi_metadata_and_process_names() {
        assert_eq!(
            format_session_display_name("@%SystemRoot%\\System32\\AudioSrv.Dll,-202", "", true),
            "System Sounds"
        );
        assert_eq!(
            format_session_display_name(
                "@%SystemRoot%\\System32\\AudioSrv.Dll,-202",
                "spotify.exe",
                false
            ),
            "Spotify"
        );
        assert_eq!(
            format_session_display_name("Discord Voice", "Discord.exe", false),
            "Discord Voice"
        );
        assert_eq!(
            format_session_display_name("", "chrome.EXE", false),
            "Chrome"
        );
    }
}
