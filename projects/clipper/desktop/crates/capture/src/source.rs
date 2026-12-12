//! What's recorded: one window, or the whole desktop (the primary monitor).

use serde::{Deserialize, Serialize};
use windows::Win32::Foundation::{POINT, RECT};
use windows::Win32::Graphics::Gdi::{
    DEVMODEW, ENUM_CURRENT_SETTINGS, EnumDisplaySettingsW, GetMonitorInfoW, HMONITOR,
    MONITOR_DEFAULTTOPRIMARY, MONITORINFO, MONITORINFOEXW, MonitorFromPoint,
};
use windows::core::PCWSTR;

use crate::window_list::WindowInfo;

/// What the video shows.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CaptureSource {
    /// One window, wherever it is and whatever covers it.
    Window(WindowInfo),
    /// Everything on the primary monitor, the mouse cursor included.
    Desktop,
}

impl CaptureSource {
    /// What to call it: the window's title, or "Desktop".
    pub fn title(&self) -> &str {
        match self {
            Self::Window(window) => &window.title,
            Self::Desktop => "Desktop",
        }
    }
}

/// The primary monitor, as it was when looked at.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Monitor {
    pub handle: HMONITOR,
    /// Its edges on the virtual desktop, in pixels: left, top, right, bottom.
    pub rect: (i32, i32, i32, i32),
    /// Its refresh rate, in Hz (0 if it couldn't be read): with `rect`, its display mode.
    pub refresh_hz: u32,
}

// An HMONITOR is a plain identifier, usable from any thread.
unsafe impl Send for Monitor {}
unsafe impl Sync for Monitor {}

/// The primary monitor, or `None` if there's none (e.g. every display is off in a remote
/// session).
pub fn primary_monitor() -> Option<Monitor> {
    let handle = unsafe { MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY) };
    if handle.is_invalid() {
        return None;
    }
    let mut info = MONITORINFOEXW {
        monitorInfo: MONITORINFO {
            cbSize: size_of::<MONITORINFOEXW>() as u32,
            ..Default::default()
        },
        ..Default::default()
    };
    if !unsafe { GetMonitorInfoW(handle, (&raw mut info).cast()) }.as_bool() {
        return None;
    }
    let RECT {
        left,
        top,
        right,
        bottom,
    } = info.monitorInfo.rcMonitor;
    let mut mode = DEVMODEW {
        dmSize: size_of::<DEVMODEW>() as u16,
        ..Default::default()
    };
    let refresh_hz = if unsafe {
        EnumDisplaySettingsW(
            PCWSTR(info.szDevice.as_ptr()),
            ENUM_CURRENT_SETTINGS,
            &mut mode,
        )
    }
    .as_bool()
    {
        mode.dmDisplayFrequency
    } else {
        0
    };
    Some(Monitor {
        handle,
        rect: (left, top, right, bottom),
        refresh_hz,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn serializes_tagged_by_kind() {
        let window = CaptureSource::Window(WindowInfo {
            hwnd: 1,
            title: "VALORANT".into(),
            exe: "VALORANT-Win64-Shipping.exe".into(),
            path: r"C:\Riot Games\VALORANT\live\ShooterGame\Binaries\Win64\VALORANT-Win64-Shipping.exe"
                .into(),
            pid: 5,
        });
        let value = serde_json::to_value(&window).unwrap();
        assert_eq!(
            value,
            json!({
                "kind": "window",
                "hwnd": 1,
                "title": "VALORANT",
                "exe": "VALORANT-Win64-Shipping.exe",
                "path": r"C:\Riot Games\VALORANT\live\ShooterGame\Binaries\Win64\VALORANT-Win64-Shipping.exe",
                "pid": 5
            })
        );
        assert_eq!(
            serde_json::from_value::<CaptureSource>(value).unwrap(),
            window
        );
        assert_eq!(
            serde_json::to_value(CaptureSource::Desktop).unwrap(),
            json!({ "kind": "desktop" })
        );
        assert_eq!(CaptureSource::Desktop.title(), "Desktop");
    }
}
