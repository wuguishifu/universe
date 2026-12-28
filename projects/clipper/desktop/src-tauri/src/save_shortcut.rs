//! The shortcut that saves a clip from anywhere, including from inside a game: the one picked in
//! settings, or else the build's default (see crate::variant).
//!
//! Keys are listened for with Raw Input, which only observes them: the game or app in front gets
//! them as well, where `RegisterHotKey` would keep them from every other app. A shortcut that another
//! app has registered that way never gets here, so those are turned down. Nor does Windows send any
//! while a window running as administrator is in front, unless Clipper is too.

use std::str::FromStr;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};

use crate::tray::Tray;

/// A held key repeats at least this often (Windows' longest delay before the first is a second). One
/// that's down again after longer was let go of without Clipper being told, like while an
/// administrator's window was in front.
const REPEATS_WITHIN: Duration = Duration::from_millis(1500);

/// A key with the modifiers held for it, and no others.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Shortcut {
    modifiers: Modifiers,
    /// Its virtual key code.
    key: u16,
    /// How the key is written for people.
    key_label: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Modifiers {
    ctrl: bool,
    alt: bool,
    shift: bool,
    win: bool,
}

/// The modifier keys that are down, left and right apart: letting go of one Ctrl leaves the other
/// held. In the order of `KEYS`.
#[derive(Clone, Copy, Debug, Default)]
struct HeldKeys([bool; 8]);

impl HeldKeys {
    /// The virtual key codes of Shift, Ctrl, Alt and Windows, the left then the right of each.
    const KEYS: [u16; 8] = [0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5, 0x5B, 0x5C];

    /// Follows a key that went down or up, if it's one of them.
    fn follow(&mut self, key: u16, down: bool) {
        if let Some(at) = Self::KEYS.iter().position(|&k| k == key) {
            self.0[at] = down;
        }
    }

    fn modifiers(self) -> Modifiers {
        let [l_shift, r_shift, l_ctrl, r_ctrl, l_alt, r_alt, l_win, r_win] = self.0;
        Modifiers {
            ctrl: l_ctrl || r_ctrl,
            alt: l_alt || r_alt,
            shift: l_shift || r_shift,
            win: l_win || r_win,
        }
    }
}

/// Reads what src/modules/settings/lib/shortcut.ts writes, like `Control+Alt+KeyS`.
impl FromStr for Shortcut {
    type Err = String;

    fn from_str(shortcut: &str) -> Result<Self, String> {
        let unusable = || format!("Clipper can't use the shortcut {shortcut}.");
        // The key's last, after any modifiers.
        let mut parts = shortcut.rsplit('+');
        let key = parts.next().unwrap_or_default();
        let mut modifiers = Modifiers::default();
        for modifier in parts {
            match modifier {
                "Control" => modifiers.ctrl = true,
                "Alt" => modifiers.alt = true,
                "Shift" => modifiers.shift = true,
                _ => return Err(unusable()),
            }
        }
        let (key, key_label) = read_key(key).ok_or_else(unusable)?;
        Ok(Self {
            modifiers,
            key,
            key_label,
        })
    }
}

impl Shortcut {
    /// How it's written for people, like `Ctrl+Alt+S`.
    fn label(&self) -> String {
        let Modifiers {
            ctrl, alt, shift, ..
        } = self.modifiers;
        [(ctrl, "Ctrl+"), (alt, "Alt+"), (shift, "Shift+")]
            .into_iter()
            .filter_map(|(held, name)| held.then_some(name))
            .chain([self.key_label.as_str()])
            .collect()
    }
}

/// A key's virtual key code and how it's written for people, from its name in lib/shortcut.ts.
fn read_key(name: &str) -> Option<(u16, String)> {
    let one = |rest: &str, valid: fn(&char) -> bool| {
        let mut chars = rest.chars();
        chars
            .next()
            .filter(valid)
            .filter(|_| chars.next().is_none())
    };
    // Letters and digits are their own virtual key codes.
    if let Some(letter) = name.strip_prefix("Key") {
        return one(letter, char::is_ascii_uppercase).map(|c| (c as u16, c.to_string()));
    }
    if let Some(digit) = name.strip_prefix("Digit") {
        return one(digit, char::is_ascii_digit).map(|c| (c as u16, c.to_string()));
    }
    if let Some(digit) = name
        .strip_prefix("Numpad")
        .and_then(|rest| one(rest, char::is_ascii_digit))
    {
        return Some((0x60 + digit as u16 - '0' as u16, format!("Num {digit}")));
    }
    if let Some(number) = name.strip_prefix('F').and_then(|n| n.parse::<u16>().ok()) {
        return (1..=24)
            .contains(&number)
            .then(|| (0x6F + number, format!("F{number}")));
    }
    let (key, label) = match name {
        "Backspace" => (0x08, "Backspace"),
        "Tab" => (0x09, "Tab"),
        "Enter" => (0x0D, "Enter"),
        "Pause" => (0x13, "Pause"),
        "Space" => (0x20, "Space"),
        "PageUp" => (0x21, "Page Up"),
        "PageDown" => (0x22, "Page Down"),
        "End" => (0x23, "End"),
        "Home" => (0x24, "Home"),
        "ArrowLeft" => (0x25, "Left"),
        "ArrowUp" => (0x26, "Up"),
        "ArrowRight" => (0x27, "Right"),
        "ArrowDown" => (0x28, "Down"),
        "Insert" => (0x2D, "Insert"),
        "Delete" => (0x2E, "Delete"),
        "NumpadMultiply" => (0x6A, "Num *"),
        "NumpadAdd" => (0x6B, "Num +"),
        "NumpadSubtract" => (0x6D, "Num -"),
        "NumpadDecimal" => (0x6E, "Num ."),
        "NumpadDivide" => (0x6F, "Num /"),
        "ScrollLock" => (0x91, "Scroll Lock"),
        "Semicolon" => (0xBA, ";"),
        "Equal" => (0xBB, "="),
        "Comma" => (0xBC, ","),
        "Minus" => (0xBD, "-"),
        "Period" => (0xBE, "."),
        "Slash" => (0xBF, "/"),
        "Backquote" => (0xC0, "`"),
        "BracketLeft" => (0xDB, "["),
        "Backslash" => (0xDC, "\\"),
        "BracketRight" => (0xDD, "]"),
        "Quote" => (0xDE, "'"),
        _ => return None,
    };
    Some((key, label.to_owned()))
}

pub struct SaveShortcut {
    default: Shortcut,
    state: Mutex<State>,
    /// False if Windows won't send Clipper the keyboard, so pressing the shortcut does nothing.
    listening: AtomicBool,
}

struct State {
    current: Shortcut,
    /// When its key was last down, until it's let go of: a held key repeats, and saves only once.
    down: Option<Instant>,
    /// While another's being picked, pressing this one doesn't save a clip.
    paused: bool,
    /// Another app had it when Clipper started. Windows sends its presses only to that app, so one
    /// that gets here means the app has let go of it.
    taken: bool,
}

impl SaveShortcut {
    /// The shortcut `saved` in settings, or `default` if there's none (or it can't be read).
    pub fn new(default: Shortcut, saved: Option<&str>) -> Self {
        let current = saved
            .and_then(|saved| {
                saved
                    .parse()
                    .inspect_err(|error| tracing::warn!(error, "using the default save shortcut"))
                    .ok()
            })
            .unwrap_or_else(|| default.clone());
        let taken = win::taken(&current);
        if taken {
            tracing::warn!(
                shortcut = current.label(),
                "another app has the save shortcut"
            );
        }
        Self {
            default,
            state: Mutex::new(State {
                current,
                down: None,
                paused: false,
                taken,
            }),
            listening: AtomicBool::new(true),
        }
    }

    /// How it's written for people, like `Alt+F9`.
    pub fn label(&self) -> String {
        self.state.lock().unwrap().current.label()
    }

    /// Whether pressing it works, as far as Clipper can tell.
    pub fn available(&self) -> bool {
        self.listening.load(Ordering::Relaxed) && !self.state.lock().unwrap().taken
    }

    /// Changes to `shortcut`, or the default if there's none. If another app has it, the old one
    /// stays, and the error says so.
    fn set(&self, shortcut: Option<&str>) -> Result<(), String> {
        let next = match shortcut {
            Some(shortcut) => shortcut.parse()?,
            None => self.default.clone(),
        };
        if win::taken(&next) {
            return Err(format!(
                "{} is already used by Windows or another app.",
                next.label()
            ));
        }
        let mut state = self.state.lock().unwrap();
        state.current = next;
        state.down = None;
        state.taken = false;
        Ok(())
    }

    /// Whether the keyboard has just pressed the shortcut, given a key that went down or up.
    fn pressed(&self, key: u16, down: bool, held: Modifiers, now: Instant) -> bool {
        let mut state = self.state.lock().unwrap();
        if key != state.current.key {
            return false;
        }
        let before = state.down.take();
        if !down {
            return false;
        }
        state.down = Some(now);
        let repeat = before.is_some_and(|at| now.duration_since(at) < REPEATS_WITHIN);
        if repeat || held != state.current.modifiers {
            return false;
        }
        state.taken = false;
        !state.paused
    }

    fn pause(&self) {
        self.state.lock().unwrap().paused = true;
    }

    /// Takes it back after a pause; otherwise does nothing.
    pub fn resume(&self) {
        self.state.lock().unwrap().paused = false;
    }
}

/// Calls `on_press` whenever the save shortcut's pressed, in any app. Started once Tauri's event
/// loop has been: it asks for the keyboard's Raw Input too, for events that Tauri doesn't pass on,
/// and a process has one window that gets it (the last to ask).
pub fn listen(app: AppHandle, on_press: impl Fn(&AppHandle) + Send + 'static) {
    std::thread::spawn(move || {
        let on_key = |key, down, held| {
            let shortcut = app.state::<SaveShortcut>();
            if shortcut.pressed(key, down, held, Instant::now()) {
                on_press(&app);
            }
        };
        if let Err(e) = win::listen(on_key) {
            tracing::error!(error = %e, "couldn't listen for the save shortcut");
        }
        app.state::<SaveShortcut>()
            .listening
            .store(false, Ordering::Relaxed);
    });
}

/// Changes the save shortcut (`null` for the default), or says why it can't be. The UI saves it in
/// the settings once this has worked.
#[tauri::command]
pub fn set_save_shortcut(
    app: AppHandle,
    save_shortcut: tauri::State<SaveShortcut>,
    shortcut: Option<String>,
) -> Result<(), String> {
    save_shortcut.set(shortcut.as_deref())?;
    app.state::<Tray>().set_shortcut(&save_shortcut.label());
    Ok(())
}

/// Stops the save shortcut from saving while another's being picked. It works again after
/// `resume_save_shortcut`, or when the window loses focus, reloads or closes.
#[tauri::command]
pub fn pause_save_shortcut(save_shortcut: tauri::State<SaveShortcut>) {
    save_shortcut.pause();
}

#[tauri::command]
pub fn resume_save_shortcut(save_shortcut: tauri::State<SaveShortcut>) {
    save_shortcut.resume();
}

mod win {
    use windows::Win32::Foundation::{
        ERROR_HOTKEY_ALREADY_REGISTERED, HWND, LPARAM, LRESULT, WPARAM,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, RegisterHotKey,
        UnregisterHotKey, VIRTUAL_KEY, VK_CONTROL, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_MENU,
        VK_RCONTROL, VK_RMENU, VK_RSHIFT, VK_SHIFT,
    };
    use windows::Win32::UI::Input::{
        GetRawInputData, HRAWINPUT, RAWINPUT, RAWINPUTDEVICE, RAWINPUTHEADER, RID_INPUT,
        RIDEV_INPUTSINK, RIM_TYPEKEYBOARD, RegisterRawInputDevices,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, HWND_MESSAGE, MSG,
        PM_NOREMOVE, PeekMessageW, RI_KEY_BREAK, RI_KEY_E0, RegisterClassW, WINDOW_EX_STYLE,
        WINDOW_STYLE, WM_INPUT, WNDCLASSW,
    };
    use windows::core::{Result, w};

    use super::{HeldKeys, Modifiers, Shortcut};

    /// Whether another app has registered `shortcut`, found by registering it for a moment.
    pub fn taken(shortcut: &Shortcut) -> bool {
        const ID: i32 = 1;
        let mut modifiers = MOD_NOREPEAT;
        for (held, modifier) in [
            (shortcut.modifiers.ctrl, MOD_CONTROL),
            (shortcut.modifiers.alt, MOD_ALT),
            (shortcut.modifiers.shift, MOD_SHIFT),
        ] {
            if held {
                modifiers |= modifier;
            }
        }
        match unsafe { RegisterHotKey(None, ID, modifiers, shortcut.key.into()) } {
            Ok(()) => {
                let _ = unsafe { UnregisterHotKey(None, ID) };
                false
            }
            Err(e) => e.code() == ERROR_HOTKEY_ALREADY_REGISTERED.to_hresult(),
        }
    }

    /// Calls `on_key` with every key that goes down or up in any app (its virtual key code, whether
    /// it went down, and the modifiers held), until the thread ends. Windows sends them to a window,
    /// so this makes one that's never shown, and runs its messages.
    pub fn listen(on_key: impl Fn(u16, bool, Modifiers)) -> Result<()> {
        unsafe {
            let instance = GetModuleHandleW(None)?.into();
            let class = WNDCLASSW {
                lpfnWndProc: Some(window_proc),
                hInstance: instance,
                lpszClassName: w!("clipper_save_shortcut"),
                ..Default::default()
            };
            RegisterClassW(&class);
            let window = CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                class.lpszClassName,
                None,
                WINDOW_STYLE::default(),
                0,
                0,
                0,
                0,
                Some(HWND_MESSAGE),
                None,
                Some(instance),
                None,
            )?;
            let keyboard = RAWINPUTDEVICE {
                // Generic desktop controls, keyboard.
                usUsagePage: 0x01,
                usUsage: 0x06,
                // Whichever app is in front.
                dwFlags: RIDEV_INPUTSINK,
                hwndTarget: window,
            };
            RegisterRawInputDevices(&[keyboard], size_of::<RAWINPUTDEVICE>() as u32)?;

            let mut held = HeldKeys::default();
            let mut message = MSG::default();
            while GetMessageW(&mut message, None, 0, 0).0 > 0 {
                if message.message == WM_INPUT
                    && let Some((key, down)) = read_key(HRAWINPUT(message.lParam.0 as _))
                {
                    held.follow(key, down);
                    // What's held now is what was held for this key only if no later one is waiting.
                    // Otherwise it's what the keys so far add up to, which can miss one let go of
                    // without Clipper being told, so it's put right whenever there's a chance.
                    // Read before looking, so that a key let go of in between is seen waiting.
                    let now = held_now();
                    if !key_waiting() {
                        held = now;
                    }
                    on_key(key, down, held.modifiers());
                }
                DispatchMessageW(&message);
            }
        }
        Ok(())
    }

    /// Cleans up after each message; they're read in `listen`.
    unsafe extern "system" fn window_proc(
        window: HWND,
        message: u32,
        w: WPARAM,
        l: LPARAM,
    ) -> LRESULT {
        unsafe { DefWindowProcW(window, message, w, l) }
    }

    /// The scan code of the right Shift key.
    const RIGHT_SHIFT: u16 = 0x36;

    fn read_key(input: HRAWINPUT) -> Option<(u16, bool)> {
        let mut data = RAWINPUT::default();
        let mut size = size_of::<RAWINPUT>() as u32;
        let read = unsafe {
            GetRawInputData(
                input,
                RID_INPUT,
                Some((&raw mut data).cast()),
                &mut size,
                size_of::<RAWINPUTHEADER>() as u32,
            )
        };
        if read == u32::MAX || read == 0 || data.header.dwType != RIM_TYPEKEYBOARD.0 {
            return None;
        }
        let keyboard = unsafe { data.data.keyboard };
        let flags = u32::from(keyboard.Flags);
        // Raw Input doesn't say left or right in the key code, only in these.
        let right = flags & RI_KEY_E0 != 0;
        let key = match VIRTUAL_KEY(keyboard.VKey) {
            VK_SHIFT if keyboard.MakeCode == RIGHT_SHIFT => VK_RSHIFT,
            VK_SHIFT => VK_LSHIFT,
            VK_CONTROL if right => VK_RCONTROL,
            VK_CONTROL => VK_LCONTROL,
            VK_MENU if right => VK_RMENU,
            VK_MENU => VK_LMENU,
            key => key,
        };
        Some((key.0, flags & RI_KEY_BREAK == 0))
    }

    fn key_waiting() -> bool {
        let mut message = MSG::default();
        unsafe { PeekMessageW(&mut message, None, WM_INPUT, WM_INPUT, PM_NOREMOVE) }.as_bool()
    }

    fn held_now() -> HeldKeys {
        // The top bit is whether it's down now.
        HeldKeys(HeldKeys::KEYS.map(|key| unsafe { GetAsyncKeyState(key.into()) } < 0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const F9: u16 = 0x78;
    const ALT: Modifiers = Modifiers {
        ctrl: false,
        alt: true,
        shift: false,
        win: false,
    };
    const NONE: Modifiers = Modifiers { alt: false, ..ALT };

    fn alt_f9() -> SaveShortcut {
        SaveShortcut::new("Alt+F9".parse().unwrap(), None)
    }

    #[test]
    fn reads_and_writes_shortcuts() {
        for (saved, key, shown) in [
            ("Alt+F9", F9, "Alt+F9"),
            ("Control+Alt+Shift+KeyS", 0x53, "Ctrl+Alt+Shift+S"),
            ("Control+Digit1", 0x31, "Ctrl+1"),
            ("Alt+Numpad1", 0x61, "Alt+Num 1"),
            ("Alt+NumpadAdd", 0x6B, "Alt+Num +"),
            ("Alt+Backquote", 0xC0, "Alt+`"),
            ("F24", 0x87, "F24"),
            ("End", 0x23, "End"),
        ] {
            let shortcut: Shortcut = saved.parse().unwrap();
            assert_eq!((shortcut.key, shortcut.label().as_str()), (key, shown));
        }
        for unusable in [
            "",
            "Alt",
            "Alt+",
            "Super+KeyS",
            "KeyAB",
            "F25",
            "Alt+F9+F8",
            "Alt++End",
            "++End",
            "+End",
        ] {
            assert!(unusable.parse::<Shortcut>().is_err(), "{unusable}");
        }
    }

    #[test]
    fn an_unreadable_saved_shortcut_is_the_default() {
        let default: Shortcut = "Alt+F9".parse().unwrap();
        assert_eq!(SaveShortcut::new(default.clone(), None).label(), "Alt+F9");
        assert_eq!(
            SaveShortcut::new(default.clone(), Some("nonsense")).label(),
            "Alt+F9"
        );
        assert_eq!(SaveShortcut::new(default, Some("End")).label(), "End");
    }

    #[test]
    fn needs_its_modifiers_and_no_others() {
        let shortcut = alt_f9();
        let now = Instant::now();
        let press = |key, held| {
            let pressed = shortcut.pressed(key, true, held, now);
            shortcut.pressed(key, false, held, now);
            pressed
        };
        assert!(press(F9, ALT));
        assert!(!press(F9, NONE));
        assert!(!press(F9, Modifiers { shift: true, ..ALT }));
        assert!(!press(F9, Modifiers { win: true, ..ALT }));
        assert!(!press(F9 - 1, ALT));
    }

    #[test]
    fn follows_left_and_right_modifiers_apart() {
        const LEFT_ALT: u16 = 0xA4;
        const RIGHT_ALT: u16 = 0xA5;
        let mut held = HeldKeys::default();
        let mut follow = |key, down| {
            held.follow(key, down);
            held.modifiers()
        };
        assert_eq!(follow(LEFT_ALT, true), ALT);
        assert_eq!(follow(RIGHT_ALT, true), ALT);
        assert_eq!(follow(F9, true), ALT);
        assert_eq!(follow(LEFT_ALT, false), ALT);
        assert_eq!(follow(RIGHT_ALT, false), NONE);
    }

    #[test]
    fn a_press_that_arrives_means_no_other_app_has_it() {
        let shortcut = alt_f9();
        shortcut.state.lock().unwrap().taken = true;
        assert!(!shortcut.pressed(F9, true, NONE, Instant::now()));
        assert!(!shortcut.available());
        shortcut.pressed(F9, false, NONE, Instant::now());
        assert!(shortcut.pressed(F9, true, ALT, Instant::now()));
        assert!(shortcut.available());
    }

    #[test]
    fn a_held_key_saves_once() {
        let shortcut = alt_f9();
        let start = Instant::now();
        let at = |ms| start + Duration::from_millis(ms);
        assert!(shortcut.pressed(F9, true, ALT, at(0)));
        assert!(!shortcut.pressed(F9, true, ALT, at(1000)));
        assert!(!shortcut.pressed(F9, true, ALT, at(2000)));
        // Let go of, and pressed again right away.
        assert!(!shortcut.pressed(F9, false, ALT, at(2010)));
        assert!(shortcut.pressed(F9, true, ALT, at(2020)));
        // Let go of without Clipper hearing about it.
        assert!(shortcut.pressed(F9, true, ALT, at(5000)));
        // Alt pressed while the key's already held isn't the shortcut.
        assert!(!shortcut.pressed(F9, false, ALT, at(5010)));
        assert!(!shortcut.pressed(F9, true, NONE, at(5020)));
        assert!(!shortcut.pressed(F9, true, ALT, at(5050)));
    }

    #[test]
    fn does_nothing_while_paused() {
        let shortcut = alt_f9();
        let now = Instant::now();
        shortcut.pause();
        assert!(!shortcut.pressed(F9, true, ALT, now));
        shortcut.pressed(F9, false, ALT, now);
        shortcut.resume();
        assert!(shortcut.pressed(F9, true, ALT, now));
    }
}
