//! A notice in a corner of the game's monitor (the top-right, unless it's been moved) when a game
//! starts recording: its name, "Recording", and the save shortcut, for [`SHOWN_FOR`].
//!
//! It's shown once per game session (a game the detector picked, from the user's list or one
//! Clipper knows; not the desktop, a pin or waiting), and only once the recorder has been capturing the game's window, with frames coming
//! in, for [`STABLE`]: a session that ends or switches before then gets none. A game that starts
//! minimized gets it once its window is drawing.
//!
//! The window is its own: transparent, always on top, out of the taskbar, click-through, and never
//! activated, so it can't take focus from (and minimize) a fullscreen game. Window capture records
//! only the game's window, so the notice isn't in clips. An exclusive-fullscreen game is drawn
//! over it.
//!
//! [`NoticeTimer`] decides when, from what [`follow`] reads, so it can be tested without windows.

use std::time::{Duration, Instant};

use clipper_capture::{CaptureSource, RecorderStatus, VideoState, WindowInfo};
use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::AppState;
use crate::games::Mode;
use crate::save_shortcut::SaveShortcut;
use crate::settings::Corner;

/// How long the game's window has to have been captured before the notice shows, so it doesn't
/// land while the game and the capture device are still settling.
pub const STABLE: Duration = Duration::from_secs(2);
/// How long the notice stays up. notice.html fades it out at the end of this.
const SHOWN_FOR: Duration = Duration::from_secs(4);
/// How often the recorder is looked at.
const TICK: Duration = Duration::from_millis(250);
/// The notice window's label.
const LABEL: &str = "notice";
/// Its size, and how far it is from the monitor's corner, in logical pixels.
const SIZE: (f64, f64) = (360.0, 76.0);
const MARGIN: f64 = 24.0;

/// What [`NoticeTimer`] looks at each tick.
#[derive(Debug)]
pub struct Observed<'a> {
    /// Why what's recorded is recorded (`Targets::mode`).
    pub mode: Option<&'a Mode>,
    /// What's wanted recorded (`Targets::wanted`).
    pub wanted: Option<&'a CaptureSource>,
    /// What the recorder is doing.
    pub recorder: &'a RecorderStatus,
    /// Settings → General → Show a notice when recording starts.
    pub enabled: bool,
}

/// A notice to show, for the game recorded in `window`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Notice {
    pub game: String,
    pub window: WindowInfo,
}

/// A game session: a game picked by the detector, by name and process. A game that makes its
/// window again is the same session; the same game started again is a new one.
#[derive(Debug, PartialEq, Eq)]
struct Session {
    game: String,
    pid: u32,
}

/// Decides when to show the notice.
#[derive(Debug, Default)]
pub struct NoticeTimer {
    session: Option<Session>,
    /// Since when the session's window has been captured, with frames coming in.
    capturing_since: Option<Instant>,
    /// Shown (or not wanted) for this session already.
    done: bool,
}

/// Whether the recorder is capturing `window` now, with frames coming in: a run of it has
/// started, has something buffered, and the window's drawing (not minimized, not silent).
fn capturing(recorder: &RecorderStatus, window: &WindowInfo) -> bool {
    let same = matches!(&recorder.source, Some(CaptureSource::Window(w))
        if w.hwnd == window.hwnd && w.pid == window.pid);
    same && recorder.recording
        && recorder.buffered_seconds > 0.0
        && recorder.video_state == Some(VideoState::Live)
}

impl NoticeTimer {
    /// The notice to show now, if it's time.
    pub fn tick(&mut self, now: Instant, observed: &Observed) -> Option<Notice> {
        let game = match (observed.mode, observed.wanted) {
            (Some(Mode::Game { name }), Some(CaptureSource::Window(window))) => {
                Some((name, window))
            }
            _ => None,
        };
        let session = game.map(|(name, window)| Session {
            game: name.clone(),
            pid: window.pid,
        });
        if session != self.session {
            self.session = session;
            self.capturing_since = None;
            self.done = false;
        }
        let (name, window) = game?;
        if !observed.enabled {
            // Switched on partway through a game, it waits for the next one.
            self.done = true;
        }
        if self.done {
            return None;
        }
        if !capturing(observed.recorder, window) {
            self.capturing_since = None;
            return None;
        }
        let since = *self.capturing_since.get_or_insert(now);
        if now.duration_since(since) < STABLE {
            return None;
        }
        self.done = true;
        Some(Notice {
            game: name.clone(),
            window: window.clone(),
        })
    }
}

/// What notice.html shows, set on `window.__CLIPPER_NOTICE__` before it loads.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Content<'a> {
    game: &'a str,
    shortcut: &'a str,
    shown_for_ms: u128,
    /// In a bottom corner, so it slides in from below rather than above.
    bottom: bool,
}

/// Watches for a game starting to record, and shows the notice for it.
pub fn follow(app: AppHandle) {
    std::thread::spawn(move || {
        let mut timer = NoticeTimer::default();
        loop {
            std::thread::sleep(TICK);
            let state = app.state::<AppState>();
            let recorder = state.recorder.status();
            // Settings before targets, as everywhere.
            let settings = state.settings.lock().unwrap().notice.clone();
            let (mode, wanted) = {
                let targets = state.targets.lock().unwrap();
                (targets.mode(), targets.wanted())
            };
            let observed = Observed {
                mode: mode.as_ref(),
                wanted: wanted.as_ref(),
                recorder: &recorder,
                enabled: settings.enabled,
            };
            if let Some(notice) = timer.tick(Instant::now(), &observed) {
                let shortcut = app.state::<SaveShortcut>().label();
                show(&app, &notice, &shortcut, settings.corner);
            }
        }
    });
}

/// Opens the notice window over `notice`'s game, and closes it after [`SHOWN_FOR`]. Called off
/// the main thread: making a window from it deadlocks on Windows.
fn show(app: &AppHandle, notice: &Notice, shortcut: &str, corner: Corner) {
    // One at a time: a notice still up for the last game goes.
    if let Some(old) = app.get_webview_window(LABEL) {
        let _ = old.destroy();
    }
    let content = Content {
        game: &notice.game,
        shortcut,
        shown_for_ms: SHOWN_FOR.as_millis(),
        bottom: corner.is_bottom(),
    };
    let script = format!(
        "window.__CLIPPER_NOTICE__ = {};",
        serde_json::to_string(&content).unwrap_or_else(|_| "null".into())
    );
    let built = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("notice.html".into()))
        .title("Clipper")
        .initialization_script(script)
        // The main window's: with others, it wouldn't open while that one is.
        .additional_browser_args(crate::tray::BROWSER_ARGS)
        .inner_size(SIZE.0, SIZE.1)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        // WS_EX_NOACTIVATE: clicking it or showing it never takes focus from the game.
        .focusable(false)
        .focused(false)
        // Shown below, where it goes, without being activated.
        .visible(false)
        .build();
    let window = match built {
        Ok(window) => window,
        Err(e) => {
            tracing::warn!(error = %e, "couldn't open the recording notice");
            return;
        }
    };
    // Not shown unless it's click-through: it'd take the clicks over the game's corner.
    if let Err(e) = window.set_ignore_cursor_events(true) {
        tracing::warn!(error = %e, "couldn't make the recording notice click-through");
        let _ = window.destroy();
        return;
    }
    match window.hwnd() {
        Ok(hwnd) => win::show_over(hwnd.0 as isize, notice.window.hwnd, SIZE, MARGIN, corner),
        Err(e) => {
            tracing::warn!(error = %e, "couldn't place the recording notice");
            let _ = window.destroy();
            return;
        }
    }
    tracing::info!(game = notice.game, "showing the recording notice");
    std::thread::spawn(move || {
        std::thread::sleep(SHOWN_FOR);
        let _ = window.destroy();
    });
}

mod win {
    use std::ffi::c_void;

    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MONITOR_DEFAULTTOPRIMARY, MONITORINFO, MonitorFromWindow,
    };
    use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
    use windows::Win32::UI::WindowsAndMessaging::{
        HWND_TOPMOST, SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SWP_SHOWWINDOW, SetWindowPos, ShowWindow,
    };

    use crate::settings::Corner;

    /// Puts `notice` in `corner` of the monitor `game` is on (the primary one if it can't tell),
    /// `size` big and `margin` in, scaled for that monitor, on top and shown without activating it.
    pub fn show_over(notice: isize, game: u64, size: (f64, f64), margin: f64, corner: Corner) {
        let notice = HWND(notice as *mut c_void);
        let game = HWND(game as *mut c_void);
        unsafe {
            let monitor = MonitorFromWindow(game, MONITOR_DEFAULTTOPRIMARY);
            let mut info = MONITORINFO {
                cbSize: size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            let area = if GetMonitorInfoW(monitor, &mut info).as_bool() {
                info.rcMonitor
            } else {
                RECT::default()
            };
            let (mut dpi_x, mut dpi_y) = (96, 96);
            let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y);
            let scale = f64::from(dpi_x) / 96.0;
            let px = |logical: f64| (logical * scale).round() as i32;
            let (width, height, margin) = (px(size.0), px(size.1), px(margin));
            let (x, y) = place(area, (width, height), margin, corner);
            let _ = SetWindowPos(
                notice,
                Some(HWND_TOPMOST),
                x,
                y,
                width,
                height,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
            let _ = ShowWindow(notice, SW_SHOWNOACTIVATE);
        }
    }

    /// The top-left of something `width` by `height`, `margin` in from `corner` of `area`.
    pub fn place(
        area: RECT,
        (width, height): (i32, i32),
        margin: i32,
        corner: Corner,
    ) -> (i32, i32) {
        let x = if corner.is_left() {
            area.left + margin
        } else {
            area.right - margin - width
        };
        let y = if corner.is_bottom() {
            area.bottom - margin - height
        } else {
            area.top + margin
        };
        (x, y)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn window(hwnd: u64, pid: u32) -> WindowInfo {
        WindowInfo {
            hwnd,
            title: "VALORANT".into(),
            exe: "VALORANT-Win64-Shipping.exe".into(),
            path: String::new(),
            pid,
        }
    }

    fn game(name: &str) -> Mode {
        Mode::Game { name: name.into() }
    }

    /// The recorder capturing `source`, with frames in and the window drawing.
    fn live(source: &CaptureSource) -> RecorderStatus {
        RecorderStatus {
            recording: true,
            source: Some(source.clone()),
            tracks: Vec::new(),
            buffered_seconds: 1.0,
            last_error: None,
            track_states: Vec::new(),
            video_state: Some(VideoState::Live),
        }
    }

    /// A recorder that's been told to record `source` but hasn't started a run yet.
    fn starting(source: &CaptureSource) -> RecorderStatus {
        RecorderStatus {
            recording: false,
            buffered_seconds: 0.0,
            video_state: None,
            ..live(source)
        }
    }

    #[test]
    fn goes_in_the_chosen_corner() {
        // A second monitor, left of the primary one and a little lower.
        let area = windows::Win32::Foundation::RECT {
            left: -1920,
            top: 100,
            right: 0,
            bottom: 1180,
        };
        let at = |corner| win::place(area, (360, 76), 24, corner);
        assert_eq!(at(Corner::TopLeft), (-1896, 124));
        assert_eq!(at(Corner::TopRight), (-384, 124));
        assert_eq!(at(Corner::BottomLeft), (-1896, 1080));
        assert_eq!(at(Corner::BottomRight), (-384, 1080));
    }

    struct Run {
        timer: NoticeTimer,
        start: Instant,
    }

    impl Run {
        fn new() -> Self {
            Self {
                timer: NoticeTimer::default(),
                start: Instant::now(),
            }
        }

        fn at(
            &mut self,
            ms: u64,
            mode: Option<&Mode>,
            wanted: Option<&CaptureSource>,
            recorder: &RecorderStatus,
        ) -> Option<Notice> {
            self.at_enabled(ms, mode, wanted, recorder, true)
        }

        fn at_enabled(
            &mut self,
            ms: u64,
            mode: Option<&Mode>,
            wanted: Option<&CaptureSource>,
            recorder: &RecorderStatus,
            enabled: bool,
        ) -> Option<Notice> {
            let observed = Observed {
                mode,
                wanted,
                recorder,
                enabled,
            };
            self.timer
                .tick(self.start + Duration::from_millis(ms), &observed)
        }
    }

    #[test]
    fn shows_once_the_game_has_been_captured_for_a_while() {
        let mut run = Run::new();
        let source = CaptureSource::Window(window(1, 10));
        let mode = game("VALORANT");
        // Picked, but the recorder hasn't started on it yet: the clock doesn't start.
        assert_eq!(
            run.at(0, Some(&mode), Some(&source), &starting(&source)),
            None
        );
        assert_eq!(
            run.at(5_000, Some(&mode), Some(&source), &starting(&source)),
            None
        );
        // Capturing from 6s: not yet at 7.9s, shown at 8s.
        assert_eq!(
            run.at(6_000, Some(&mode), Some(&source), &live(&source)),
            None
        );
        assert_eq!(
            run.at(7_900, Some(&mode), Some(&source), &live(&source)),
            None
        );
        assert_eq!(
            run.at(8_000, Some(&mode), Some(&source), &live(&source)),
            Some(Notice {
                game: "VALORANT".into(),
                window: window(1, 10),
            })
        );
        // Once a session.
        assert_eq!(
            run.at(20_000, Some(&mode), Some(&source), &live(&source)),
            None
        );
    }

    #[test]
    fn waits_for_frames_and_a_window_thats_drawing() {
        let mut run = Run::new();
        let source = CaptureSource::Window(window(1, 10));
        let mode = game("VALORANT");
        let empty = RecorderStatus {
            buffered_seconds: 0.0,
            ..live(&source)
        };
        let minimized = RecorderStatus {
            video_state: Some(VideoState::NotInFocus),
            ..live(&source)
        };
        assert_eq!(run.at(0, Some(&mode), Some(&source), &empty), None);
        assert_eq!(run.at(3_000, Some(&mode), Some(&source), &empty), None);
        assert_eq!(
            run.at(4_000, Some(&mode), Some(&source), &live(&source)),
            None
        );
        // Minimized partway: the clock starts again once it's back.
        assert_eq!(run.at(5_000, Some(&mode), Some(&source), &minimized), None);
        assert_eq!(
            run.at(6_000, Some(&mode), Some(&source), &live(&source)),
            None
        );
        assert_eq!(
            run.at(7_000, Some(&mode), Some(&source), &live(&source)),
            None
        );
        assert!(
            run.at(8_000, Some(&mode), Some(&source), &live(&source))
                .is_some()
        );
    }

    #[test]
    fn waits_until_the_recorder_is_on_the_games_window() {
        let mut run = Run::new();
        let source = CaptureSource::Window(window(1, 10));
        let mode = game("VALORANT");
        // Still recording the desktop from before the game was picked.
        let desktop = live(&CaptureSource::Desktop);
        assert_eq!(run.at(0, Some(&mode), Some(&source), &desktop), None);
        assert_eq!(run.at(5_000, Some(&mode), Some(&source), &desktop), None);
        assert_eq!(
            run.at(5_500, Some(&mode), Some(&source), &live(&source)),
            None
        );
        assert!(
            run.at(7_500, Some(&mode), Some(&source), &live(&source))
                .is_some()
        );
    }

    #[test]
    fn never_shows_for_the_desktop_a_pin_or_waiting() {
        let mut run = Run::new();
        let desktop = CaptureSource::Desktop;
        let pinned = CaptureSource::Window(window(1, 10));
        for s in 0..10 {
            let ms = s * 1_000;
            assert_eq!(
                run.at(ms, Some(&Mode::Desktop), Some(&desktop), &live(&desktop)),
                None
            );
        }
        for s in 10..20 {
            let ms = s * 1_000;
            assert_eq!(
                run.at(ms, Some(&Mode::Pinned), Some(&pinned), &live(&pinned)),
                None
            );
        }
        let idle = starting(&desktop);
        assert_eq!(run.at(25_000, Some(&Mode::Waiting), None, &idle), None);
        assert_eq!(run.at(30_000, None, None, &idle), None);
    }

    #[test]
    fn drops_a_session_that_ends_or_switches_before_its_shown() {
        let mut run = Run::new();
        let valorant = CaptureSource::Window(window(1, 10));
        let league = CaptureSource::Window(window(2, 20));
        let desktop = CaptureSource::Desktop;
        assert_eq!(
            run.at(
                0,
                Some(&game("VALORANT")),
                Some(&valorant),
                &live(&valorant)
            ),
            None
        );
        // Switched to another game by focus a second in: its own notice, 2s after it's captured.
        assert_eq!(
            run.at(
                1_000,
                Some(&game("League")),
                Some(&league),
                &live(&valorant)
            ),
            None
        );
        assert_eq!(
            run.at(1_500, Some(&game("League")), Some(&league), &live(&league)),
            None
        );
        assert_eq!(
            run.at(3_500, Some(&game("League")), Some(&league), &live(&league))
                .map(|n| n.game),
            Some("League".into())
        );

        // A game that exits before it's been captured long enough gets none.
        let mut run = Run::new();
        assert_eq!(
            run.at(
                0,
                Some(&game("VALORANT")),
                Some(&valorant),
                &live(&valorant)
            ),
            None
        );
        assert_eq!(
            run.at(1_000, Some(&Mode::Desktop), Some(&desktop), &live(&desktop)),
            None
        );
        assert_eq!(
            run.at(5_000, Some(&Mode::Desktop), Some(&desktop), &live(&desktop)),
            None
        );
    }

    #[test]
    fn shows_again_for_the_next_session_but_not_a_new_window() {
        let mut run = Run::new();
        let mode = game("VALORANT");
        let first = CaptureSource::Window(window(1, 10));
        run.at(0, Some(&mode), Some(&first), &live(&first));
        assert!(
            run.at(2_000, Some(&mode), Some(&first), &live(&first))
                .is_some()
        );
        // The game makes its window again: the same session.
        let remade = CaptureSource::Window(window(5, 10));
        run.at(3_000, Some(&mode), Some(&remade), &live(&remade));
        assert_eq!(
            run.at(6_000, Some(&mode), Some(&remade), &live(&remade)),
            None
        );
        // It exits and starts again: a new one.
        let desktop = CaptureSource::Desktop;
        run.at(7_000, Some(&Mode::Desktop), Some(&desktop), &live(&desktop));
        let again = CaptureSource::Window(window(7, 30));
        run.at(8_000, Some(&mode), Some(&again), &live(&again));
        assert!(
            run.at(10_000, Some(&mode), Some(&again), &live(&again))
                .is_some()
        );
    }

    #[test]
    fn shows_nothing_with_the_setting_off() {
        let mut run = Run::new();
        let mode = game("VALORANT");
        let source = CaptureSource::Window(window(1, 10));
        let recorder = live(&source);
        assert_eq!(
            run.at_enabled(0, Some(&mode), Some(&source), &recorder, false),
            None
        );
        assert_eq!(
            run.at_enabled(5_000, Some(&mode), Some(&source), &recorder, false),
            None
        );
        // Switched on partway through the game: the next game gets one.
        assert_eq!(run.at(6_000, Some(&mode), Some(&source), &recorder), None);
        assert_eq!(run.at(9_000, Some(&mode), Some(&source), &recorder), None);
    }
}
