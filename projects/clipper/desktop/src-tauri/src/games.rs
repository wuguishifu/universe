//! Picks what's recorded when nothing's pinned: a game from the user's list while one's running,
//! else the desktop (if that's on), else nothing until a game starts.
//!
//! A game is running once one of its windows is up (shown, not minimized, and big enough to be
//! the game rather than a splash screen) for [`SETTLE`]: launchers and splash screens come and go
//! first, and each switch starts the buffer over. Its session then lasts until it exits, is taken
//! off the list, or has had no window for [`GONE`]; minimizing it or switching away from it doesn't
//! end it. With two games running, the one in front is recorded once it's been there for
//! [`FOCUS`].
//!
//! [`Detector`] is fed what [`look`] sees each tick, so it can be tested without real windows.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use clipper_capture::{
    CaptureSource, WindowInfo, client_area, foreground_pid, list_windows, window_minimized,
};
use serde::Serialize;

use crate::settings::{Game, GameSettings};

/// How long a game's window has to be up before the game's recorded.
pub const SETTLE: Duration = Duration::from_secs(3);
/// How long a running game can have no window before its session ends.
pub const GONE: Duration = Duration::from_secs(3);
/// How long another running game has to be in front before it's recorded instead.
pub const FOCUS: Duration = Duration::from_secs(3);
/// The smallest a game's window can be and count as the game, in pixels.
const MIN_SIZE: (u32, u32) = (640, 360);

/// One window, as it was when looked at.
#[derive(Clone, Debug)]
pub struct Seen {
    pub window: WindowInfo,
    pub minimized: bool,
    /// Its client area's size, in pixels.
    pub size: (u32, u32),
}

/// The windows that could be recorded, and which process is in front.
#[derive(Clone, Debug, Default)]
pub struct Snapshot {
    pub windows: Vec<Seen>,
    pub foreground_pid: Option<u32>,
}

/// Looks at the windows open now.
pub fn look() -> Snapshot {
    let windows = list_windows()
        .into_iter()
        .map(|window| {
            let size = client_area(window.hwnd).map_or((0, 0), |a| {
                (
                    (a.right - a.left).max(0) as u32,
                    (a.bottom - a.top).max(0) as u32,
                )
            });
            Seen {
                minimized: window_minimized(window.hwnd),
                size,
                window,
            }
        })
        .collect();
    Snapshot {
        windows,
        foreground_pid: foreground_pid(),
    }
}

/// Why what's recorded is recorded. Mirrored by `CaptureMode` in src/modules/tauri/lib/commands.ts.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Mode {
    /// A game from the list is running.
    Game { name: String },
    /// No game is running: the desktop, as set in Settings → Games.
    Desktop,
    /// Picked by hand, until Clipper restarts or the window closes.
    Pinned,
    /// No game is running, and the desktop isn't recorded without one.
    Waiting,
}

/// The game being recorded.
#[derive(Debug)]
struct Session {
    pid: u32,
    exe: String,
    name: String,
    window: WindowInfo,
    /// Since when it's had no window.
    gone_since: Option<Instant>,
}

impl Session {
    fn new(seen: &Seen, game: &Game) -> Self {
        Self {
            pid: seen.window.pid,
            exe: game.exe.clone(),
            name: game.name.clone(),
            window: seen.window.clone(),
            gone_since: None,
        }
    }
}

#[derive(Debug, Default)]
pub struct Detector {
    session: Option<Session>,
    /// Since when each game process (by pid) has had a window up.
    up_since: HashMap<u32, Instant>,
    /// Another game in front of the one recorded, and since when.
    focus: Option<(u32, Instant)>,
}

fn find<'a>(games: &'a GameSettings, exe: &str) -> Option<&'a Game> {
    games.list.iter().find(|g| g.exe.eq_ignore_ascii_case(exe))
}

/// Whether `source` is a game from the list: a window of a listed exe, picked by the detector or
/// pinned. Uploads wait while one is recorded, so they don't take its bandwidth; the desktop or
/// any other window doesn't hold them up.
pub fn is_game(source: Option<&CaptureSource>, games: &GameSettings) -> bool {
    matches!(source, Some(CaptureSource::Window(w)) if find(games, &w.exe).is_some())
}

fn area(seen: &Seen) -> u64 {
    u64::from(seen.size.0) * u64::from(seen.size.1)
}

impl Detector {
    /// What to record now, and why, given what's open (`snapshot`), the user's games, and whether
    /// a process is still running (`alive`).
    pub fn tick(
        &mut self,
        now: Instant,
        snapshot: &Snapshot,
        games: &GameSettings,
        alive: impl Fn(u32) -> bool,
    ) -> (Option<CaptureSource>, Mode) {
        // Each game process's biggest window that's up.
        let mut up: HashMap<u32, (&Seen, &Game)> = HashMap::new();
        for seen in &snapshot.windows {
            if seen.minimized || seen.size.0 < MIN_SIZE.0 || seen.size.1 < MIN_SIZE.1 {
                continue;
            }
            // A window can outlast its process for a moment: an exited game isn't started again.
            let Some(game) = find(games, &seen.window.exe).filter(|_| alive(seen.window.pid))
            else {
                continue;
            };
            let biggest = up.entry(seen.window.pid).or_insert((seen, game));
            if area(seen) > area(biggest.0) {
                *biggest = (seen, game);
            }
        }
        self.up_since.retain(|pid, _| up.contains_key(pid));
        for pid in up.keys() {
            self.up_since.entry(*pid).or_insert(now);
        }
        let settled = |pid: u32| {
            self.up_since
                .get(&pid)
                .is_some_and(|since| now.duration_since(*since) >= SETTLE)
        };

        if let Some(session) = &mut self.session {
            let game = find(games, &session.exe);
            // Its windows, by exe as well as pid: a pid can be reused once the game exits.
            let theirs = |w: &&Seen| {
                w.window.pid == session.pid && w.window.exe.eq_ignore_ascii_case(&session.exe)
            };
            let has_window = snapshot.windows.iter().any(|w| theirs(&w));
            let gone_for = if has_window {
                session.gone_since = None;
                Duration::ZERO
            } else {
                now.duration_since(*session.gone_since.get_or_insert(now))
            };
            if game.is_none() || !alive(session.pid) || gone_for >= GONE {
                tracing::info!(game = session.name, "the game's session ended");
                self.session = None;
            } else {
                session.name = game.map_or_else(|| session.name.clone(), |g| g.name.clone());
                // Its window was replaced by another (a game making its window again, say): the
                // biggest that's up, else its biggest, even if minimized or small.
                // By handle, not title: a game retitling its window (a match's name, say) is the
                // same window, and recording it again would start the buffer over.
                let same = |w: &Seen| {
                    w.window.hwnd == session.window.hwnd && w.window.pid == session.window.pid
                };
                if !snapshot.windows.iter().any(same) {
                    let replacement = up.get(&session.pid).map(|(seen, _)| *seen).or_else(|| {
                        snapshot
                            .windows
                            .iter()
                            .filter(theirs)
                            .max_by_key(|w| area(w))
                    });
                    if let Some(seen) = replacement {
                        session.window = seen.window.clone();
                    }
                }
            }
        }

        // Another settled game in front for long enough takes over.
        let in_front = snapshot
            .foreground_pid
            .filter(|pid| up.contains_key(pid) && settled(*pid));
        match (&self.session, in_front) {
            (Some(session), Some(pid)) if pid != session.pid => {
                let since = match self.focus {
                    Some((focused, since)) if focused == pid => since,
                    _ => self.focus.insert((pid, now)).1,
                };
                if now.duration_since(since) >= FOCUS {
                    let (seen, game) = up[&pid];
                    self.session = Some(Session::new(seen, game));
                    self.focus = None;
                }
            }
            _ => self.focus = None,
        }

        if self.session.is_none() {
            // The game in front, or else the one that's been up longest.
            let started = in_front.or_else(|| {
                up.keys()
                    .copied()
                    .filter(|pid| settled(*pid))
                    .min_by_key(|pid| self.up_since[pid])
            });
            if let Some(pid) = started {
                let (seen, game) = up[&pid];
                tracing::info!(game = game.name, exe = game.exe, pid, "a game started");
                self.session = Some(Session::new(seen, game));
            }
        }

        match &self.session {
            Some(session) => (
                Some(CaptureSource::Window(session.window.clone())),
                Mode::Game {
                    name: session.name.clone(),
                },
            ),
            None if games.record_desktop => (Some(CaptureSource::Desktop), Mode::Desktop),
            None => (None, Mode::Waiting),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const VALORANT: &str = "VALORANT-Win64-Shipping.exe";
    const LEAGUE: &str = "League of Legends.exe";

    fn games(record_desktop: bool) -> GameSettings {
        GameSettings {
            list: vec![
                Game {
                    exe: VALORANT.into(),
                    name: "VALORANT".into(),
                },
                Game {
                    exe: LEAGUE.into(),
                    name: "League".into(),
                },
            ],
            record_desktop,
        }
    }

    fn window(hwnd: u64, pid: u32, exe: &str) -> Seen {
        Seen {
            window: WindowInfo {
                hwnd,
                title: exe.trim_end_matches(".exe").into(),
                exe: exe.into(),
                pid,
            },
            minimized: false,
            size: (1920, 1080),
        }
    }

    fn snapshot(windows: &[Seen], foreground_pid: Option<u32>) -> Snapshot {
        Snapshot {
            windows: windows.to_vec(),
            foreground_pid,
        }
    }

    /// Ticks once a second, from `start + from` to `start + to` seconds, all seeing `seen`.
    fn run(
        detector: &mut Detector,
        start: Instant,
        (from, to): (u64, u64),
        seen: &Snapshot,
        games: &GameSettings,
    ) -> (Option<CaptureSource>, Mode) {
        let mut last = None;
        for s in from..=to {
            last = Some(detector.tick(start + Duration::from_secs(s), seen, games, |_| true));
        }
        last.unwrap()
    }

    fn game(name: &str) -> Mode {
        Mode::Game { name: name.into() }
    }

    #[test]
    fn only_a_listed_game_counts_as_a_game() {
        let games = games(true);
        let window = |exe: &str| Some(CaptureSource::Window(window(1, 10, exe).window));
        assert!(is_game(window(VALORANT).as_ref(), &games));
        assert!(is_game(window(&VALORANT.to_uppercase()).as_ref(), &games));
        assert!(!is_game(window("Discord.exe").as_ref(), &games));
        assert!(!is_game(Some(&CaptureSource::Desktop), &games));
        assert!(!is_game(None, &games));
    }

    #[test]
    fn records_the_desktop_or_waits_without_a_game() {
        let mut detector = Detector::default();
        let now = Instant::now();
        let notepad = snapshot(&[window(1, 10, "notepad.exe")], Some(10));
        assert_eq!(
            detector.tick(now, &notepad, &games(true), |_| true),
            (Some(CaptureSource::Desktop), Mode::Desktop)
        );
        assert_eq!(
            detector.tick(now, &notepad, &games(false), |_| true),
            (None, Mode::Waiting)
        );
    }

    #[test]
    fn records_a_game_once_its_window_has_been_up_a_while() {
        let mut detector = Detector::default();
        let start = Instant::now();
        let games = games(true);
        let up = snapshot(&[window(1, 10, &VALORANT.to_lowercase())], Some(10));
        // Matched case aside, but not straight away.
        assert_eq!(
            run(&mut detector, start, (0, 2), &up, &games).1,
            Mode::Desktop
        );
        let (source, mode) = run(&mut detector, start, (3, 3), &up, &games);
        assert_eq!(mode, game("VALORANT"));
        assert!(matches!(source, Some(CaptureSource::Window(w)) if w.hwnd == 1));
    }

    #[test]
    fn ignores_small_and_minimized_windows_until_the_game_is_up() {
        let mut detector = Detector::default();
        let start = Instant::now();
        let games = games(true);
        let mut splash = window(1, 10, VALORANT);
        splash.size = (600, 300);
        let mut minimized = window(2, 11, LEAGUE);
        minimized.minimized = true;
        let seen = snapshot(&[splash, minimized], None);
        assert_eq!(
            run(&mut detector, start, (0, 10), &seen, &games).1,
            Mode::Desktop
        );
    }

    #[test]
    fn keeps_a_minimized_game_until_it_has_no_window_for_a_while() {
        let mut detector = Detector::default();
        let start = Instant::now();
        let games = games(true);
        let up = snapshot(&[window(1, 10, VALORANT)], Some(10));
        run(&mut detector, start, (0, 3), &up, &games);

        let mut minimized = window(1, 10, VALORANT);
        minimized.minimized = true;
        let away = snapshot(&[minimized, window(2, 20, "chrome.exe")], Some(20));
        assert_eq!(
            run(&mut detector, start, (4, 30), &away, &games).1,
            game("VALORANT")
        );

        // Its window's gone, though it's still running (back in its launcher, say).
        let gone = snapshot(&[window(2, 20, "chrome.exe")], Some(20));
        assert_eq!(
            run(&mut detector, start, (31, 33), &gone, &games).1,
            game("VALORANT")
        );
        assert_eq!(
            run(&mut detector, start, (34, 34), &gone, &games).1,
            Mode::Desktop
        );
    }

    #[test]
    fn ends_the_session_when_the_game_exits_or_leaves_the_list() {
        let start = Instant::now();
        let up = snapshot(&[window(1, 10, VALORANT)], Some(10));

        let mut detector = Detector::default();
        run(&mut detector, start, (0, 3), &up, &games(true));
        let exited = detector.tick(start + Duration::from_secs(4), &up, &games(true), |_| false);
        assert_eq!(exited.1, Mode::Desktop);

        let mut detector = Detector::default();
        run(&mut detector, start, (0, 3), &up, &games(true));
        let mut fewer = games(false);
        fewer.list.remove(0);
        assert_eq!(
            run(&mut detector, start, (4, 4), &up, &fewer).1,
            Mode::Waiting
        );
    }

    #[test]
    fn follows_the_game_in_front_after_a_while() {
        let mut detector = Detector::default();
        let start = Instant::now();
        let games = games(true);
        let both = [window(1, 10, VALORANT), window(2, 20, LEAGUE)];
        assert_eq!(
            run(
                &mut detector,
                start,
                (0, 5),
                &snapshot(&both, Some(10)),
                &games
            )
            .1,
            game("VALORANT")
        );
        // A quick look at the other game doesn't switch.
        run(
            &mut detector,
            start,
            (6, 7),
            &snapshot(&both, Some(20)),
            &games,
        );
        assert_eq!(
            run(
                &mut detector,
                start,
                (8, 8),
                &snapshot(&both, Some(10)),
                &games
            )
            .1,
            game("VALORANT")
        );
        // Staying on it does.
        assert_eq!(
            run(
                &mut detector,
                start,
                (9, 11),
                &snapshot(&both, Some(20)),
                &games
            )
            .1,
            game("VALORANT")
        );
        let (source, mode) = run(
            &mut detector,
            start,
            (12, 12),
            &snapshot(&both, Some(20)),
            &games,
        );
        assert_eq!(mode, game("League"));
        assert!(matches!(source, Some(CaptureSource::Window(w)) if w.hwnd == 2));
    }

    #[test]
    fn ends_the_session_when_its_pid_is_reused() {
        let mut detector = Detector::default();
        let start = Instant::now();
        let games = games(true);
        run(
            &mut detector,
            start,
            (0, 3),
            &snapshot(&[window(1, 10, VALORANT)], Some(10)),
            &games,
        );
        // The game exited, and another app got its pid.
        let reused = snapshot(&[window(2, 10, "notepad.exe")], Some(10));
        assert_eq!(
            run(&mut detector, start, (4, 6), &reused, &games).1,
            game("VALORANT")
        );
        assert_eq!(
            run(&mut detector, start, (7, 7), &reused, &games).1,
            Mode::Desktop
        );
    }

    #[test]
    fn follows_a_game_whose_new_window_is_minimized() {
        let mut detector = Detector::default();
        let start = Instant::now();
        let games = games(true);
        run(
            &mut detector,
            start,
            (0, 3),
            &snapshot(&[window(1, 10, VALORANT)], Some(10)),
            &games,
        );
        let mut minimized = window(5, 10, VALORANT);
        minimized.minimized = true;
        let (source, mode) = run(
            &mut detector,
            start,
            (4, 4),
            &snapshot(&[minimized], None),
            &games,
        );
        assert_eq!(mode, game("VALORANT"));
        assert!(matches!(source, Some(CaptureSource::Window(w)) if w.hwnd == 5));
    }

    #[test]
    fn keeps_the_same_window_when_a_game_retitles_it() {
        let mut detector = Detector::default();
        let start = Instant::now();
        let games = games(true);
        let first = run(
            &mut detector,
            start,
            (0, 3),
            &snapshot(&[window(1, 10, VALORANT)], Some(10)),
            &games,
        );
        let mut retitled = window(1, 10, VALORANT);
        retitled.window.title = "VALORANT - Ascent".into();
        let after = run(
            &mut detector,
            start,
            (4, 4),
            &snapshot(&[retitled], Some(10)),
            &games,
        );
        // The same source, so the recorder carries on.
        assert_eq!(after, first);
    }

    #[test]
    fn follows_a_game_that_makes_its_window_again() {
        let mut detector = Detector::default();
        let start = Instant::now();
        let games = games(true);
        run(
            &mut detector,
            start,
            (0, 3),
            &snapshot(&[window(1, 10, VALORANT)], Some(10)),
            &games,
        );
        let (source, mode) = run(
            &mut detector,
            start,
            (4, 4),
            &snapshot(&[window(5, 10, VALORANT)], Some(10)),
            &games,
        );
        assert_eq!(mode, game("VALORANT"));
        assert!(matches!(source, Some(CaptureSource::Window(w)) if w.hwnd == 5));
    }
}
