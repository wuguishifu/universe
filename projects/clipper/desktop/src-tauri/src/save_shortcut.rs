//! The shortcut that saves a clip from anywhere, including from inside a game: the one picked in
//! settings, or else the build's default (see crate::variant).
//!
//! Everything that registers or unregisters it runs on the main thread (setup, window events and
//! commands that aren't async), which the plugin does its work on: from another thread, holding the
//! lock while waiting for the main thread could deadlock.

use std::sync::Mutex;

use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};

use crate::tray::Tray;

pub struct SaveShortcut {
    default: Shortcut,
    state: Mutex<State>,
}

struct State {
    current: Shortcut,
    /// False when Windows wouldn't give it to Clipper (another app has it), or while paused.
    registered: bool,
    /// Let go of while another's being picked, so that pressing it reaches the settings page
    /// rather than saving a clip.
    paused: bool,
}

impl SaveShortcut {
    /// Registers the shortcut `saved` in settings, or `default` if there's none (or it can't be
    /// read).
    pub fn new(app: &AppHandle, default: Shortcut, saved: Option<&str>) -> Self {
        let current = match saved.map(str::parse) {
            Some(Ok(shortcut)) => shortcut,
            Some(Err(e)) => {
                tracing::warn!(error = %e, saved, "couldn't read the save shortcut; using the default");
                default
            }
            None => default,
        };
        Self {
            default,
            state: Mutex::new(State {
                current,
                registered: register(app, current),
                paused: false,
            }),
        }
    }

    /// How it's written for people, like `Alt+F9`.
    pub fn label(&self) -> String {
        label(&self.state.lock().unwrap().current)
    }

    /// Whether pressing it works (or will, once it's no longer paused).
    pub fn available(&self) -> bool {
        let state = self.state.lock().unwrap();
        state.registered || state.paused
    }

    /// Changes to `shortcut`, or the default if there's none. If Windows won't give Clipper the new
    /// one, the old one stays, and the error says so.
    fn set(&self, app: &AppHandle, shortcut: Option<&str>) -> Result<(), String> {
        let next = match shortcut {
            Some(shortcut) => shortcut
                .parse()
                .map_err(|_| "Clipper can't use that shortcut.".to_owned())?,
            None => self.default,
        };
        let mut state = self.state.lock().unwrap();
        // The same one again is worth another try if Windows wouldn't give it before.
        if next != state.current || !(state.registered || state.paused) {
            if !register(app, next) {
                return Err(format!(
                    "{} is already used by Windows or another app.",
                    label(&next)
                ));
            }
            if state.registered {
                unregister(app, state.current);
            }
            state.current = next;
            state.registered = true;
            state.paused = false;
        }
        Ok(())
    }

    fn pause(&self, app: &AppHandle) {
        let mut state = self.state.lock().unwrap();
        if state.registered {
            unregister(app, state.current);
            state.registered = false;
            state.paused = true;
        }
    }

    /// Takes it back after a pause; otherwise does nothing.
    pub fn resume(&self, app: &AppHandle) {
        let mut state = self.state.lock().unwrap();
        if state.paused {
            state.registered = register(app, state.current);
            state.paused = false;
        }
    }
}

/// Changes the save shortcut (`null` for the default), or says why it can't be. The UI saves it in
/// the settings once this has worked.
#[tauri::command]
pub fn set_save_shortcut(
    app: AppHandle,
    save_shortcut: tauri::State<SaveShortcut>,
    shortcut: Option<String>,
) -> Result<(), String> {
    save_shortcut.set(&app, shortcut.as_deref())?;
    app.state::<Tray>().set_shortcut(&save_shortcut.label());
    Ok(())
}

/// Lets go of the save shortcut while another's being picked. It's taken back by
/// `resume_save_shortcut`, or when the window loses focus, reloads or closes.
#[tauri::command]
pub fn pause_save_shortcut(app: AppHandle, save_shortcut: tauri::State<SaveShortcut>) {
    save_shortcut.pause(&app);
}

#[tauri::command]
pub fn resume_save_shortcut(app: AppHandle, save_shortcut: tauri::State<SaveShortcut>) {
    save_shortcut.resume(&app);
}

fn register(app: &AppHandle, shortcut: Shortcut) -> bool {
    app.global_shortcut()
        .register(shortcut)
        .inspect_err(|e| {
            tracing::error!(error = %e, shortcut = label(&shortcut), "couldn't register the save shortcut");
        })
        .is_ok()
}

fn unregister(app: &AppHandle, shortcut: Shortcut) {
    if let Err(e) = app.global_shortcut().unregister(shortcut) {
        tracing::warn!(error = %e, shortcut = label(&shortcut), "couldn't unregister the save shortcut");
    }
}

fn label(shortcut: &Shortcut) -> String {
    let modifiers = [
        (Modifiers::CONTROL, "Ctrl"),
        (Modifiers::ALT, "Alt"),
        (Modifiers::SHIFT, "Shift"),
        (Modifiers::SUPER, "Win"),
    ];
    let mut parts: Vec<String> = modifiers
        .into_iter()
        .filter(|(modifier, _)| shortcut.mods.contains(*modifier))
        .map(|(_, name)| name.to_owned())
        .collect();
    parts.push(key_label(shortcut.key));
    parts.join("+")
}

fn key_label(key: Code) -> String {
    let name = match key {
        Code::Backquote => "`",
        Code::Backslash => "\\",
        Code::BracketLeft => "[",
        Code::BracketRight => "]",
        Code::Comma => ",",
        Code::Equal => "=",
        Code::Minus => "-",
        Code::Period => ".",
        Code::Quote => "'",
        Code::Semicolon => ";",
        Code::Slash => "/",
        Code::PageUp => "Page Up",
        Code::PageDown => "Page Down",
        Code::ScrollLock => "Scroll Lock",
        Code::NumpadAdd => "Num +",
        Code::NumpadSubtract => "Num -",
        Code::NumpadMultiply => "Num *",
        Code::NumpadDivide => "Num /",
        Code::NumpadDecimal => "Num .",
        _ => {
            let code = key.to_string();
            if let Some(digit) = code.strip_prefix("Numpad") {
                return format!("Num {digit}");
            }
            return ["Key", "Digit", "Arrow"]
                .into_iter()
                .find_map(|prefix| code.strip_prefix(prefix))
                .unwrap_or(&code)
                .to_owned();
        }
    };
    name.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_shortcuts_for_people() {
        // As src/modules/settings/lib/shortcut.ts writes them.
        for (saved, shown) in [
            ("Alt+F9", "Alt+F9"),
            ("Control+Alt+Shift+KeyS", "Ctrl+Alt+Shift+S"),
            ("Control+Digit1", "Ctrl+1"),
            ("Alt+Numpad1", "Alt+Num 1"),
            ("Alt+NumpadAdd", "Alt+Num +"),
            ("Control+ArrowUp", "Ctrl+Up"),
            ("Alt+Backquote", "Alt+`"),
            ("Alt+PageDown", "Alt+Page Down"),
            ("End", "End"),
        ] {
            assert_eq!(label(&saved.parse().unwrap()), shown);
        }
    }
}
