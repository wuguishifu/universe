//! The top-level windows a user might want to record, for picking one by hand.

use serde::{Deserialize, Serialize};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Dwm::{
    DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute,
};
use windows::Win32::Graphics::Gdi::ClientToScreen;
use windows::Win32::System::Threading::{
    GetCurrentProcessId, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    QueryFullProcessImageNameW,
};
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetThreadDpiAwarenessContext,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GW_OWNER, GWL_EXSTYLE, GetClientRect, GetForegroundWindow, GetWindow,
    GetWindowLongPtrW, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, IsIconic,
    IsWindow, IsWindowVisible, WS_EX_TOOLWINDOW,
};
use windows::core::{BOOL, PWSTR};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowInfo {
    /// The window's handle. Handles are 32-bit values even on 64-bit Windows, so this is exact
    /// as a JS number.
    pub hwnd: u64,
    pub title: String,
    /// The executable's file name, e.g. `VALORANT-Win64-Shipping.exe`. Empty when the process
    /// can't be opened.
    pub exe: String,
    /// The executable's full path, which games are recognized by (a list's entries are the ends of
    /// paths, like `win64/cs2.exe`). Empty when the process can't be opened.
    #[serde(default)]
    pub path: String,
    pub pid: u32,
}

pub(crate) fn hwnd(value: u64) -> HWND {
    HWND(value as usize as *mut _)
}

/// Whether the window is still open. A closed window's handle can be given to a new window,
/// so it also has to belong to the same process.
pub fn window_exists(window: &WindowInfo) -> bool {
    let handle = hwnd(window.hwnd);
    if !unsafe { IsWindow(Some(handle)) }.as_bool() {
        return false;
    }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(handle, Some(&mut pid)) };
    pid == window.pid
}

/// The process of the window in front, the one the user's working in, if there is one.
pub fn foreground_pid() -> Option<u32> {
    let window = unsafe { GetForegroundWindow() };
    if window.is_invalid() {
        return None;
    }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) };
    (pid != 0).then_some(pid)
}

/// Whether the window is minimized: Windows.Graphics.Capture sends it no frames then.
pub fn window_minimized(handle: u64) -> bool {
    unsafe { IsIconic(hwnd(handle)).as_bool() }
}

/// Where the window's client area (what it draws, without its title bar and borders) is in a
/// Windows.Graphics.Capture frame of it, which shows the window's visible frame.
///
/// In physical pixels, as the frame is: the calling thread is made per-monitor DPI aware while
/// it's worked out, as otherwise Windows scales the client area's position and size (but not the
/// frame's) for a process that isn't.
pub fn client_area(handle: u64) -> Option<RECT> {
    let previous =
        unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    let area = physical_client_area(hwnd(handle));
    if !previous.is_invalid() {
        unsafe { SetThreadDpiAwarenessContext(previous) };
    }
    area
}

fn physical_client_area(window: HWND) -> Option<RECT> {
    let mut frame = RECT::default();
    unsafe {
        DwmGetWindowAttribute(
            window,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&raw mut frame).cast(),
            size_of::<RECT>() as u32,
        )
    }
    .ok()?;
    let mut client = RECT::default();
    unsafe { GetClientRect(window, &mut client) }.ok()?;
    let mut origin = POINT::default();
    if !unsafe { ClientToScreen(window, &mut origin) }.as_bool() {
        return None;
    }
    let (left, top) = (origin.x - frame.left, origin.y - frame.top);
    Some(RECT {
        left,
        top,
        right: left + client.right,
        bottom: top + client.bottom,
    })
}

pub(crate) fn exe_name(pid: u32) -> String {
    file_name(&exe_path(pid)).to_owned()
}

/// The last part of a Windows path.
fn file_name(path: &str) -> &str {
    path.rsplit('\\').next().unwrap_or_default()
}

/// The process's executable's full path, or empty when the process can't be opened.
pub(crate) fn exe_path(pid: u32) -> String {
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            PWSTR(buf.as_mut_ptr()),
            &mut len,
        )
        .is_ok();
        let _ = CloseHandle(process);
        if !ok {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..len as usize])
    }
}

/// Visible, unowned, titled windows that aren't tool windows, cloaked (hidden UWP frames,
/// windows on other virtual desktops) or Clipper's own: roughly what Alt+Tab shows.
fn is_candidate(window: HWND) -> bool {
    unsafe {
        if !IsWindowVisible(window).as_bool() || GetWindowTextLengthW(window) == 0 {
            return false;
        }
        if GetWindow(window, GW_OWNER).is_ok_and(|owner| !owner.is_invalid()) {
            return false;
        }
        if GetWindowLongPtrW(window, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0 {
            return false;
        }
        let mut cloaked = 0u32;
        let _ = DwmGetWindowAttribute(
            window,
            DWMWA_CLOAKED,
            (&raw mut cloaked).cast(),
            size_of::<u32>() as u32,
        );
        cloaked == 0
    }
}

unsafe extern "system" fn collect(window: HWND, list: LPARAM) -> BOOL {
    let list = unsafe { &mut *(list.0 as *mut Vec<HWND>) };
    if is_candidate(window) {
        list.push(window);
    }
    BOOL(1)
}

/// The windows that can be recorded, in Z order (front first).
pub fn list_windows() -> Vec<WindowInfo> {
    let mut handles: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(collect), LPARAM(&raw mut handles as isize));
    }
    let own_pid = unsafe { GetCurrentProcessId() };
    handles
        .into_iter()
        .filter_map(|window| unsafe {
            let mut pid = 0u32;
            GetWindowThreadProcessId(window, Some(&mut pid));
            if pid == own_pid {
                return None;
            }
            let mut buf = vec![0u16; GetWindowTextLengthW(window) as usize + 1];
            let len = GetWindowTextW(window, &mut buf);
            let path = exe_path(pid);
            Some(WindowInfo {
                hwnd: window.0 as usize as u64,
                title: String::from_utf16_lossy(&buf[..len as usize]),
                exe: file_name(&path).to_owned(),
                path,
                pid,
            })
        })
        .collect()
}
