//! When frames are sent to the encoder, and with what timestamps.
//!
//! Each frame Windows.Graphics.Capture delivers is encoded at the time it was captured, so motion
//! keeps the game's own timing (variable frame rate) rather than being resampled onto a 60 Hz grid,
//! which drops and repeats frames whenever the two clocks drift past each other. A window only
//! sends frames when it changes, though, and none while it's minimized, and the encoder has to
//! keep going for the buffer to keep its keyframes: so when no frame arrives in time, the last one
//! is repeated, or while the window is minimized, a card saying so is sent instead.
//!
//! This is only the timing, with no GPU in it, so it can be tested on its own.

use std::time::Duration;

use serde::Serialize;

use crate::Timestamp;

/// A window that isn't minimized but sends nothing for this long has probably stopped being
/// captured (a display mode change can do that), and its capture is started again.
pub const STALL: Duration = Duration::from_secs(10);
/// A window showing something that doesn't change sends nothing either, and a restart only gets
/// the one frame a new capture always starts with. So each restart in a row waits twice as long
/// as the last, up to this, until the window sends frames again.
pub const MAX_STALL: Duration = Duration::from_secs(320);

/// A window that isn't minimized but sends no new frame for this long shows as
/// [`VideoState::NoFrames`].
pub const NO_FRAMES: Duration = Duration::from_secs(3);

/// What the video is showing, for the UI.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum VideoState {
    /// The window, as it draws.
    #[default]
    Live,
    /// The window is minimized: the card.
    NotInFocus,
    /// The window hasn't sent a new frame for a while ([`NO_FRAMES`]): its last frame, repeated.
    /// A window showing something that doesn't change looks the same as one that's stopped
    /// being captured.
    NoFrames,
}

/// What's sent in place of a frame that didn't come.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fill {
    /// The last frame again: the window is showing the same thing.
    Repeat,
    /// The window is minimized, or hasn't sent a frame yet.
    Card,
}

#[derive(Debug)]
pub struct Pacer {
    /// The time between frames at the highest frame rate, in ticks.
    interval: i64,
    /// The last timestamp handed out, and whether it was a fill.
    last: Option<(Timestamp, bool)>,
    /// When the last captured frame was, if there's been one.
    last_frame: Option<Timestamp>,
    /// When a fill is due if no frame comes first.
    next_fill: Timestamp,
    /// When the window last wasn't expected to send frames: the start, a capture restart, or
    /// while minimized. A stall is only counted from then.
    watched_since: Timestamp,
    /// How long without frames counts as a stall: [`STALL`], doubled by each restart in a row.
    stall_after: Duration,
    /// Frames since the last restart. A new capture always sends one, so it takes two to show
    /// the window is drawing again.
    frames_since_restart: u32,
    /// When the window last showed it's drawing: a frame (not counting the one a restarted
    /// capture always sends), or being minimized or started, which it's given time to draw after.
    drawn_at: Timestamp,
}

impl Pacer {
    pub fn new(fps: u32, now: Timestamp) -> Self {
        let interval = Timestamp::TICKS_PER_SECOND / i64::from(fps.max(1));
        Self {
            interval,
            last: None,
            last_frame: None,
            // As after a frame: half an interval of slack.
            next_fill: Timestamp(now.0 + interval * 3 / 2),
            watched_since: now,
            stall_after: STALL,
            // The first frame isn't the one a restart sends.
            frames_since_restart: 1,
            drawn_at: now,
        }
    }

    /// When to call [`Pacer::fill`] if no frame arrives before then.
    pub fn deadline(&self) -> Timestamp {
        self.next_fill
    }

    /// A frame captured at `pts` arrived. Returns the timestamp to encode it at, or `None` to
    /// skip it: it came less than three quarters of an interval after the frame before it. That
    /// keeps a game drawing at 144 Hz near the highest frame rate, while a window drawing at it,
    /// a millisecond or two early or late, keeps every frame.
    pub fn frame(&mut self, pts: Timestamp) -> Option<Timestamp> {
        self.frames_since_restart = self.frames_since_restart.saturating_add(1);
        if self.frames_since_restart >= 2 {
            self.stall_after = STALL;
            self.drawn_at = self.drawn_at.max(pts);
        }
        let at = match self.last {
            Some((last, false)) if pts.0 - last.0 < self.interval * 3 / 4 => return None,
            // A fill was sent at its deadline, and this frame, captured around then, arrived
            // just after: it still goes out, after the fill.
            Some((last, true)) => Timestamp(pts.0.max(last.0 + 1)),
            _ => pts,
        };
        self.last = Some((at, false));
        self.last_frame = Some(pts);
        // Half an interval of slack, so a window drawing at the highest frame rate doesn't get
        // repeats on timer jitter.
        self.next_fill = Timestamp(at.0 + self.interval * 3 / 2);
        Some(at)
    }

    /// At `now`, with no frame since the deadline: what to send and its timestamp, if a fill is
    /// due. Fills are stamped at their deadlines, so a late wake-up doesn't show in the timing.
    pub fn fill(&mut self, now: Timestamp, minimized: bool) -> Option<(Fill, Timestamp)> {
        if now < self.next_fill {
            return None;
        }
        let kind = if minimized || self.last_frame.is_none() {
            Fill::Card
        } else {
            Fill::Repeat
        };
        let mut at = self.next_fill;
        if let Some((last, _)) = self.last {
            at = Timestamp(at.0.max(last.0 + 1));
        }
        self.next_fill = Timestamp(at.0 + self.interval);
        // Woken far too late (the system was busy): start again from now rather than sending a
        // burst of fills to catch up.
        if self.next_fill <= now {
            self.next_fill = Timestamp(now.0 + self.interval);
        }
        self.last = Some((at, true));
        Some((kind, at))
    }

    /// Whether the window seems to have stopped being captured: not minimized, yet nothing for
    /// [`STALL`] (or longer, after restarts in a row: see [`MAX_STALL`]) since the last frame, the
    /// last restart, or it being minimized.
    pub fn stalled(&mut self, now: Timestamp, minimized: bool) -> bool {
        if minimized {
            self.watched_since = now;
            return false;
        }
        let since = self
            .last_frame
            .map_or(self.watched_since, |f| f.max(self.watched_since));
        now.since(since) >= self.stall_after
    }

    /// What the video shows at `now`.
    pub fn state(&mut self, now: Timestamp, minimized: bool) -> VideoState {
        if minimized {
            self.drawn_at = now;
            VideoState::NotInFocus
        } else if now.since(self.drawn_at) >= NO_FRAMES {
            VideoState::NoFrames
        } else {
            VideoState::Live
        }
    }

    /// The capture was started again at `now` after a stall: the next is counted from here, and
    /// takes twice as long unless the window sends frames again first.
    pub fn restarted(&mut self, now: Timestamp) {
        self.watched_since = now;
        self.stall_after = (self.stall_after * 2).min(MAX_STALL);
        self.frames_since_restart = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MS: i64 = Timestamp::TICKS_PER_SECOND / 1000;

    fn ms(n: i64) -> Timestamp {
        Timestamp(n * MS)
    }

    /// 50 fps, so an interval is a round 20ms.
    fn pacer() -> Pacer {
        Pacer::new(50, ms(0))
    }

    #[test]
    fn encodes_frames_at_their_capture_times() {
        let mut p = pacer();
        assert_eq!(p.frame(ms(5)), Some(ms(5)));
        // Uneven, as a game's frames are: kept as they are.
        assert_eq!(p.frame(ms(27)), Some(ms(27)));
        assert_eq!(p.frame(ms(44)), Some(ms(44)));
    }

    #[test]
    fn skips_frames_faster_than_the_highest_rate() {
        let mut p = pacer();
        assert_eq!(p.frame(ms(0)), Some(ms(0)));
        assert_eq!(p.frame(ms(14)), None);
        assert_eq!(p.frame(ms(15)), Some(ms(15)));
        // A window at the highest rate, a little early: kept.
        assert_eq!(p.frame(ms(33)), Some(ms(33)));
    }

    #[test]
    fn repeats_the_last_frame_when_none_comes() {
        let mut p = pacer();
        p.frame(ms(0));
        // Due 1.5 intervals after the frame, not one: a frame a little late isn't repeated.
        assert_eq!(p.deadline(), ms(30));
        assert_eq!(p.fill(ms(29), false), None);
        assert_eq!(p.fill(ms(31), false), Some((Fill::Repeat, ms(30))));
        // Then every interval, stamped at the deadline however late the wake-up was.
        assert_eq!(p.fill(ms(53), false), Some((Fill::Repeat, ms(50))));
        assert_eq!(p.deadline(), ms(70));
        // A real frame picks straight back up.
        assert_eq!(p.frame(ms(61)), Some(ms(61)));
        assert_eq!(p.deadline(), ms(91));
    }

    #[test]
    fn sends_a_card_while_minimized_or_before_the_first_frame() {
        let mut p = pacer();
        // No frame yet: there's nothing to repeat.
        assert_eq!(p.fill(ms(30), false), Some((Fill::Card, ms(30))));
        p.frame(ms(40));
        assert_eq!(p.fill(ms(70), true), Some((Fill::Card, ms(70))));
        assert_eq!(p.fill(ms(90), false), Some((Fill::Repeat, ms(90))));
    }

    #[test]
    fn keeps_timestamps_increasing() {
        let mut p = pacer();
        p.frame(ms(0));
        assert_eq!(p.fill(ms(30), false), Some((Fill::Repeat, ms(30))));
        // Captured just before the repeat went out, delivered just after: it goes after it.
        assert_eq!(p.frame(ms(29)), Some(Timestamp(ms(30).0 + 1)));
    }

    #[test]
    fn starts_from_now_after_waking_far_too_late() {
        let mut p = pacer();
        p.frame(ms(0));
        assert_eq!(p.fill(ms(500), false), Some((Fill::Repeat, ms(30))));
        // Not a burst of 23 fills to catch up: the next is an interval from now.
        assert_eq!(p.deadline(), ms(520));
    }

    #[test]
    fn notices_a_window_that_stopped_being_captured() {
        let mut p = pacer();
        let stall = STALL.as_millis() as i64;
        p.frame(ms(1000));
        assert!(!p.stalled(ms(1000 + stall - 1), false));
        assert!(p.stalled(ms(1000 + stall), false));

        // Minimized windows send nothing, and that's expected: counted from when it's restored.
        assert!(!p.stalled(ms(50_000), true));
        assert!(!p.stalled(ms(50_000 + stall - 1), false));
        assert!(p.stalled(ms(50_000 + stall), false));

        // And from a restart.
        p.restarted(ms(70_000));
        assert!(!p.stalled(ms(70_000 + 2 * stall - 1), false));

        // Before any frame, from the start.
        let mut p = pacer();
        assert!(p.stalled(ms(stall), false));
    }

    #[test]
    fn backs_off_restarting_a_window_that_just_doesnt_change() {
        let mut p = pacer();
        let stall = STALL.as_millis() as i64;
        let mut now = 0;
        // A static window: each restart gets the one frame a new capture sends, then nothing.
        for wait in [1, 2, 4, 8, 16, 32, 32] {
            assert!(!p.stalled(ms(now + wait * stall - 1), false), "{wait}");
            assert!(p.stalled(ms(now + wait * stall), false), "{wait}");
            now += wait * stall;
            p.restarted(ms(now));
            p.frame(ms(now));
        }
        // The window draws again: back to the usual wait.
        p.frame(ms(now + 25));
        assert!(p.stalled(ms(now + 25 + stall), false));
    }

    #[test]
    fn tells_the_ui_what_the_video_shows() {
        let mut p = pacer();
        let no_frames = NO_FRAMES.as_millis() as i64;
        // Given time to send its first frame.
        assert_eq!(p.state(ms(no_frames - 1), false), VideoState::Live);
        assert_eq!(p.state(ms(no_frames), false), VideoState::NoFrames);
        p.frame(ms(5000));
        assert_eq!(p.state(ms(5000 + no_frames - 1), false), VideoState::Live);
        assert_eq!(p.state(ms(9000), true), VideoState::NotInFocus);
        // Restored: given time to draw again.
        assert_eq!(p.state(ms(9000 + no_frames - 1), false), VideoState::Live);
        assert_eq!(p.state(ms(9000 + no_frames), false), VideoState::NoFrames);
        // A restart's frame doesn't count as the window drawing; the next does.
        p.restarted(ms(20_000));
        p.frame(ms(20_010));
        assert_eq!(p.state(ms(20_020), false), VideoState::NoFrames);
        p.frame(ms(20_030));
        assert_eq!(p.state(ms(20_040), false), VideoState::Live);
    }
}
