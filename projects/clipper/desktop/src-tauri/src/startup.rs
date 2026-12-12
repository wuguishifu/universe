//! Launching Clipper when the user signs in to Windows ("Launch at startup" in settings).
//!
//! A value in the user's `Run` key starts Clipper with [`AUTOSTART_ARG`]; with "minimized" picked,
//! that launch stays in the tray rather than opening the window. The value is kept in step with
//! the setting at every launch and every change, so it follows the exe if Clipper is installed
//! somewhere else.

use std::path::Path;

use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, WIN32_ERROR};
use windows::Win32::System::Registry::{
    HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_SZ, RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW,
};
use windows::core::HSTRING;

use crate::settings::Startup;

/// What the `Run` value starts Clipper with, so it knows it was launched at sign-in.
pub const AUTOSTART_ARG: &str = "--autostart";
/// Where Windows looks for programs to start when the user signs in.
pub const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

/// Whether this process was started by the `Run` value, rather than by the user.
pub fn launched_at_startup() -> bool {
    std::env::args().skip(1).any(|arg| arg == AUTOSTART_ARG)
}

/// Whether a launch opens the window: every one does, except one at sign-in with "minimized".
pub fn opens_window(startup: Startup, at_startup: bool) -> bool {
    !(at_startup && startup == Startup::Minimized)
}

/// The command the `Run` value holds.
fn command(exe: &Path) -> String {
    format!("\"{}\" {AUTOSTART_ARG}", exe.display())
}

/// Adds, updates or removes the value `name` in `key` (under HKEY_CURRENT_USER) so that Clipper
/// starts at sign-in only if `startup` says to. Writes nothing if it's already right.
pub fn sync(key: &str, name: &str, startup: Startup, exe: &Path) -> Result<(), String> {
    let wanted = (startup != Startup::Off).then(|| command(exe));
    let current = read(key, name)?;
    if current == wanted {
        return Ok(());
    }
    match wanted {
        Some(command) => write(key, name, &command),
        None => remove(key, name),
    }
}

fn read(key: &str, name: &str) -> Result<Option<String>, String> {
    let (key, name) = (HSTRING::from(key), HSTRING::from(name));
    let mut size = 0u32;
    // SAFETY: asks for the size only; the strings outlive the call.
    let found = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            &key,
            &name,
            RRF_RT_REG_SZ,
            None,
            None,
            Some(&mut size),
        )
    };
    if found == ERROR_FILE_NOT_FOUND {
        return Ok(None);
    }
    check(found, "read")?;
    let mut buffer = vec![0u16; (size as usize).div_ceil(2)];
    // SAFETY: `buffer` holds `size` bytes, which is what the call may write.
    let read = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            &key,
            &name,
            RRF_RT_REG_SZ,
            None,
            Some(buffer.as_mut_ptr().cast()),
            Some(&mut size),
        )
    };
    if read == ERROR_FILE_NOT_FOUND {
        return Ok(None);
    }
    check(read, "read")?;
    // `size` counts the terminating null, which isn't part of the value.
    buffer.truncate((size as usize / 2).saturating_sub(1));
    Ok(Some(String::from_utf16_lossy(&buffer)))
}

fn write(key: &str, name: &str, value: &str) -> Result<(), String> {
    let data: Vec<u16> = value.encode_utf16().chain([0]).collect();
    // SAFETY: `data` is a null-terminated UTF-16 string of the length given.
    let written = unsafe {
        RegSetKeyValueW(
            HKEY_CURRENT_USER,
            &HSTRING::from(key),
            &HSTRING::from(name),
            REG_SZ.0,
            Some(data.as_ptr().cast()),
            (data.len() * 2) as u32,
        )
    };
    check(written, "write")
}

fn remove(key: &str, name: &str) -> Result<(), String> {
    // SAFETY: the strings outlive the call.
    let removed =
        unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, &HSTRING::from(key), &HSTRING::from(name)) };
    if removed == ERROR_FILE_NOT_FOUND {
        return Ok(());
    }
    check(removed, "remove")
}

fn check(result: WIN32_ERROR, what: &str) -> Result<(), String> {
    result
        .ok()
        .map_err(|e| format!("couldn't {what} the startup entry: {e}"))
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    #[test]
    fn opens_the_window_unless_started_minimized_at_sign_in() {
        assert!(opens_window(Startup::Off, false));
        assert!(opens_window(Startup::Minimized, false));
        assert!(opens_window(Startup::Open, true));
        assert!(!opens_window(Startup::Minimized, true));
        // Not by the Run value, which only exists with startup on, but by hand.
        assert!(opens_window(Startup::Off, true));
    }

    #[test]
    fn keeps_the_entry_in_step_with_the_setting() {
        // A key of the test's own, not the real Run key.
        let key = r"Software\wuguishifu\clipper-desktop-tests";
        let name = format!("startup-{}", std::process::id());
        let exe = PathBuf::from(r"C:\Program Files\Clipper\Clipper.exe");
        let moved = PathBuf::from(r"D:\Apps\Clipper\Clipper.exe");

        sync(key, &name, Startup::Off, &exe).unwrap();
        assert_eq!(read(key, &name).unwrap(), None);
        sync(key, &name, Startup::Minimized, &exe).unwrap();
        assert_eq!(
            read(key, &name).unwrap().as_deref(),
            Some(r#""C:\Program Files\Clipper\Clipper.exe" --autostart"#)
        );
        sync(key, &name, Startup::Open, &moved).unwrap();
        assert_eq!(
            read(key, &name).unwrap().as_deref(),
            Some(r#""D:\Apps\Clipper\Clipper.exe" --autostart"#)
        );
        sync(key, &name, Startup::Off, &moved).unwrap();
        assert_eq!(read(key, &name).unwrap(), None);
        sync(key, &name, Startup::Off, &moved).unwrap();
        // SAFETY: the string outlives the call. Fails, harmlessly, if another run's value is in it.
        let _ = unsafe {
            windows::Win32::System::Registry::RegDeleteKeyW(HKEY_CURRENT_USER, &HSTRING::from(key))
        };
    }
}
