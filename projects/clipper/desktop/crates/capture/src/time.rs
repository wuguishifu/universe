use std::ops::{Add, Sub};
use std::time::Duration;

use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};

/// A point on the capture clock, in 100ns ticks (the unit of Windows' `REFERENCE_TIME`).
///
/// WASAPI and Windows.Graphics.Capture both report QPC-based times, so audio and video stamped
/// from them line up once converted to this unit.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Timestamp(pub i64);

impl Timestamp {
    pub const TICKS_PER_SECOND: i64 = 10_000_000;

    /// Now, on the clock Windows.Graphics.Capture stamps frames with (`SystemRelativeTime`).
    pub fn now() -> Self {
        let (mut counter, mut frequency) = (0, 0);
        unsafe {
            // Neither fails on Windows XP or later.
            let _ = QueryPerformanceCounter(&mut counter);
            let _ = QueryPerformanceFrequency(&mut frequency);
        }
        Self::from_qpc(counter, frequency)
    }

    /// A performance-counter reading in ticks, without overflowing for counters of any age.
    fn from_qpc(counter: i64, frequency: i64) -> Self {
        let frequency = frequency.max(1);
        let whole = counter / frequency * Self::TICKS_PER_SECOND;
        let part = counter % frequency * Self::TICKS_PER_SECOND / frequency;
        Self(whole + part)
    }

    pub fn from_duration(duration: Duration) -> Self {
        Self(i64::try_from(duration.as_nanos() / 100).unwrap_or(i64::MAX))
    }

    /// The time from `earlier` to `self`, or zero when `earlier` is later.
    pub fn since(self, earlier: Timestamp) -> Duration {
        let ticks = u64::try_from(self.0.saturating_sub(earlier.0)).unwrap_or(0);
        Duration::from_nanos(ticks.saturating_mul(100))
    }
}

impl Add<Duration> for Timestamp {
    type Output = Timestamp;

    fn add(self, rhs: Duration) -> Timestamp {
        Timestamp(self.0.saturating_add(Timestamp::from_duration(rhs).0))
    }
}

impl Sub<Duration> for Timestamp {
    type Output = Timestamp;

    fn sub(self, rhs: Duration) -> Timestamp {
        Timestamp(self.0.saturating_sub(Timestamp::from_duration(rhs).0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_durations_to_ticks() {
        assert_eq!(
            Timestamp::from_duration(Duration::from_secs(1)).0,
            Timestamp::TICKS_PER_SECOND
        );
        assert_eq!(
            Timestamp(25_000_000).since(Timestamp(5_000_000)),
            Duration::from_secs(2)
        );
        assert_eq!(Timestamp(0).since(Timestamp(10)), Duration::ZERO);
        assert_eq!(Timestamp(10) + Duration::from_micros(1), Timestamp(20));
    }

    #[test]
    fn converts_performance_counter_readings() {
        // A 10 MHz counter is already in ticks; a 3 MHz one is scaled, even years in.
        assert_eq!(Timestamp::from_qpc(123, 10_000_000), Timestamp(123));
        let years = 3_000_000 * 86_400 * 365 * 5;
        assert_eq!(
            Timestamp::from_qpc(years + 1_500_000, 3_000_000),
            Timestamp(years / 3 * 10 + 5_000_000)
        );
        // Now is on the same clock as itself, and moves forward.
        let (a, b) = (Timestamp::now(), Timestamp::now());
        assert!(b >= a && a.0 > 0);
    }
}
