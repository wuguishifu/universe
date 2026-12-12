//! A clip's Mix track: the tracks [`audio::mixed_tracks`] picks, kept raw while recording (each
//! source's own samples, side by side), and added together when a clip is saved. The sum is
//! measured (EBU R128 integrated loudness, over the clip), turned toward [`TARGET_LUFS`], limited
//! so peaks stay under [`CEILING`], and encoded to AAC like the other tracks.
//!
//! With "Normalize volume" on, each source is first measured on its own and turned toward
//! [`SOURCE_TARGET_LUFS`] before they're added, so a loud game and a quiet microphone end up about
//! as loud as each other. Only the Mix is changed: each source's own track is encoded as it's
//! captured (see [`crate::audio_encode::AacSink`]).
//!
//! The samples are kept rather than encoded as they come because the gains depend on the whole
//! clip: about 23 MB a minute per mixed source, in a [`ReplayBuffer`] of chunks as audio capture
//! hands them over. Each source is kept apart rather than summed so it can be measured and turned
//! up or down by itself.
//!
//! [`ReplayBuffer`]: crate::buffer::ReplayBuffer

use std::collections::VecDeque;

use ebur128::{EbuR128, Mode};

use crate::audio::{self, BYTES_PER_FRAME, CHANNELS, SAMPLE_RATE};
use crate::audio_encode::AacEncoder;
use crate::{Packet, Timestamp};

/// How loud a clip's mix is made: -16 LUFS, as for most streaming and social sites.
pub const TARGET_LUFS: f64 = -16.0;
/// The most a mix is turned up. Quiet clips stay quiet rather than having their noise floor
/// turned up to full loudness, and silent ones stay silent.
pub const MAX_GAIN_DB: f64 = 12.0;
/// How loud each source is made before they're added, with "Normalize volume" on: -23 LUFS, the
/// EBU R128 reference. Any common level does, as the sum is turned toward [`TARGET_LUFS`] after;
/// this one leaves headroom for several sources to add up.
pub const SOURCE_TARGET_LUFS: f64 = -23.0;
/// The most a source is turned up to meet the others, so a very quiet one isn't turned up into
/// hiss.
pub const MAX_SOURCE_GAIN_DB: f64 = 20.0;
/// A source measured quieter than this (or not at all: below the -70 LUFS absolute gate) is
/// only noise, or silence, and is left as it is rather than turned up.
pub const SILENT_BELOW_LUFS: f64 = -60.0;
/// The highest a sample goes after the limiter: -1 dBFS.
pub const CEILING: f32 = 0.891;
/// How far ahead the limiter looks, so it's turned down by the time a peak arrives rather than
/// cutting it off: 5ms.
const LOOKAHEAD: usize = SAMPLE_RATE as usize / 200;
/// How quickly the limiter lets go after a peak: 50ms to get most of the way back.
const RELEASE_SECONDS: f64 = 0.05;
/// Frames encoded at a time.
const ENCODE_FRAMES: usize = SAMPLE_RATE as usize;

/// The sources picked by `mixed` (indexes), from an interleaved stream of `sources` sources (see
/// [`audio::AudioSink`]): still interleaved, one stereo `f32` frame per mixed source per frame.
pub fn mixed_frames(interleaved: &[u8], sources: usize, mixed: &[usize]) -> Vec<u8> {
    let mut out = Vec::with_capacity(interleaved.len() / sources.max(1) * mixed.len());
    for frame in interleaved.chunks_exact(BYTES_PER_FRAME * sources) {
        for &source in mixed {
            out.extend_from_slice(&frame[source * BYTES_PER_FRAME..(source + 1) * BYTES_PER_FRAME]);
        }
    }
    out
}

/// Each of `sources` sources' stereo samples, from chunks of [`mixed_frames`].
fn split(chunks: &[Packet], sources: usize) -> Vec<Vec<f32>> {
    let channels = usize::from(CHANNELS);
    let samples = chunks.iter().map(|c| c.data.len()).sum::<usize>() / 4 / sources.max(1);
    let mut out = vec![Vec::with_capacity(samples); sources];
    for chunk in chunks {
        let floats = chunk.data.as_chunks::<4>().0;
        for frame in floats.chunks_exact(channels * sources) {
            for (source, samples) in frame.chunks_exact(channels).zip(&mut out) {
                samples.extend(source.iter().map(|b| f32::from_le_bytes(*b)));
            }
        }
    }
    out
}

/// `sources` (stereo, all as long as the first) added together, each times its gain.
pub fn sum(sources: &[Vec<f32>], gains: &[f32]) -> Vec<f32> {
    let Some(first) = sources.first() else {
        return Vec::new();
    };
    (0..first.len())
        .map(|i| {
            sources
                .iter()
                .zip(gains)
                .map(|(source, gain)| source[i] * gain)
                .sum()
        })
        .collect()
}

/// The integrated loudness of stereo `samples`, in LUFS (ITU-R BS.1770-4: K-weighted, in 400ms
/// blocks overlapping by 75%, gated at -70 LUFS and then 10 LU under the ungated loudness);
/// `None` if it's silent (or too short to measure).
pub fn loudness(samples: &[f32]) -> Option<f64> {
    let mut meter = EbuR128::new(u32::from(CHANNELS), SAMPLE_RATE, Mode::I).ok()?;
    meter.add_frames_f32(samples).ok()?;
    meter.loudness_global().ok().filter(|l| l.is_finite())
}

/// The gain that brings a mix measured at `loudness` to [`TARGET_LUFS`], at most
/// [`MAX_GAIN_DB`]. Unmeasured (silent), it's left as it is.
pub fn gain_db(loudness: Option<f64>) -> f64 {
    loudness.map_or(0.0, |l| (TARGET_LUFS - l).min(MAX_GAIN_DB))
}

/// The gain that brings a source measured at `loudness` to [`SOURCE_TARGET_LUFS`], at most
/// [`MAX_SOURCE_GAIN_DB`]. A source quieter than [`SILENT_BELOW_LUFS`], or unmeasured, is left as
/// it is.
pub fn source_gain_db(loudness: Option<f64>) -> f64 {
    match loudness {
        Some(l) if l >= SILENT_BELOW_LUFS => (SOURCE_TARGET_LUFS - l).min(MAX_SOURCE_GAIN_DB),
        _ => 0.0,
    }
}

fn linear(db: f64) -> f32 {
    10f64.powf(db / 20.0) as f32
}

/// Turns stereo `samples` down where they'd go over `ceiling`, smoothly: the gain comes down
/// over [`LOOKAHEAD`] before a peak, so the peak is under the ceiling by the time it arrives,
/// and goes back up over [`RELEASE_SECONDS`]. Done on the whole clip at once, so looking ahead
/// doesn't delay anything.
pub fn limit(samples: &mut [f32], ceiling: f32) {
    let channels = usize::from(CHANNELS);
    let frames = samples.len() / channels;
    // The gain each frame needs on its own.
    let needed: Vec<f32> = samples
        .chunks_exact(channels)
        .map(|frame| {
            let peak = frame.iter().fold(0f32, |m, s| m.max(s.abs()));
            if peak > ceiling { ceiling / peak } else { 1.0 }
        })
        .collect();
    // The lowest of the next LOOKAHEAD frames' (a sliding minimum: a queue of indexes whose
    // gains go up from front to back)...
    let mut ahead = vec![1f32; frames];
    let mut window: VecDeque<usize> = VecDeque::new();
    for i in (0..frames).rev() {
        while window.back().is_some_and(|&j| needed[j] >= needed[i]) {
            window.pop_back();
        }
        window.push_back(i);
        while window.front().is_some_and(|&j| j >= i + LOOKAHEAD) {
            window.pop_front();
        }
        ahead[i] = needed[window[0]];
    }
    // ...averaged over the last LOOKAHEAD frames, so it ramps down rather than jumping. Every
    // frame in the average that a peak's frame is in has a minimum at or under the peak's gain,
    // so the peak still gets at least the gain it needs. That goes for the frames before the
    // start too: they count as needing the lowest gain of the frames their LOOKAHEAD reaches, so
    // a peak in the first few milliseconds still gets turned down enough.
    let mut before = Vec::with_capacity(LOOKAHEAD);
    let mut lowest = 1f32;
    for &g in needed.iter().take(LOOKAHEAD - 1) {
        lowest = lowest.min(g);
        before.push(lowest);
    }
    let release = (-1.0 / (RELEASE_SECONDS * f64::from(SAMPLE_RATE))).exp() as f32;
    // The frame k frames before frame 0's (k from 1). One reaching past the end of a clip shorter
    // than LOOKAHEAD gets the whole clip's lowest.
    let lead = |k: usize| {
        before
            .get(LOOKAHEAD - 1 - k)
            .or(before.last())
            .copied()
            .unwrap_or(1.0)
    };
    // In f64, so millions of additions and subtractions don't drift.
    let mut sum: f64 = (1..LOOKAHEAD).map(|k| f64::from(lead(k))).sum();
    let mut gain = 1f32;
    for i in 0..frames {
        // In: this frame. Out: the frame LOOKAHEAD before it, which before the start is one of
        // those counted above (none leaves at the first frame, as the sum began one short).
        sum += f64::from(ahead[i]);
        if i >= LOOKAHEAD {
            sum -= f64::from(ahead[i - LOOKAHEAD]);
        } else if i > 0 {
            sum -= f64::from(lead(LOOKAHEAD - i));
        }
        let smoothed = (sum / LOOKAHEAD as f64) as f32;
        // Down as quickly as the ramp goes, back up slowly.
        gain = smoothed.min(1.0 - (1.0 - gain) * release);
        for s in &mut samples[i * channels..(i + 1) * channels] {
            *s *= gain;
        }
    }
}

/// A clip's Mix, ready for the MP4.
pub struct Mix {
    pub packets: Vec<Packet>,
    /// The encoder's `AudioSpecificConfig`.
    pub config: Vec<u8>,
    /// How loud the sources added together measured, and how far that was turned up or down.
    pub loudness: Option<f64>,
    pub gain_db: f64,
    /// With "Normalize volume" on, how loud each source measured on its own, and how far it was
    /// turned up or down before they were added; empty with it off.
    pub sources: Vec<SourceLevel>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SourceLevel {
    pub loudness: Option<f64>,
    pub gain_db: f64,
}

/// The gains that make each of `sources` about as loud as the others, measured from frame `skip`
/// (see [`source_gain_db`]).
pub fn normalize(sources: &[Vec<f32>], skip: usize) -> Vec<SourceLevel> {
    let channels = usize::from(CHANNELS);
    sources
        .iter()
        .map(|samples| {
            let loudness = loudness(&samples[(skip * channels).min(samples.len())..]);
            SourceLevel {
                loudness,
                gain_db: source_gain_db(loudness),
            }
        })
        .collect()
}

/// The Mix's samples, before they're encoded: `sources` added together (each turned toward the
/// others first if `normalize_sources`), then the sum measured from frame `skip`, turned toward
/// [`TARGET_LUFS`] and limited.
pub fn mix_samples(
    sources: &[Vec<f32>],
    skip: usize,
    normalize_sources: bool,
) -> (Vec<f32>, Option<f64>, f64, Vec<SourceLevel>) {
    let levels = if normalize_sources {
        normalize(sources, skip)
    } else {
        Vec::new()
    };
    let gains: Vec<f32> = if normalize_sources {
        levels.iter().map(|l| linear(l.gain_db)).collect()
    } else {
        vec![1.0; sources.len()]
    };
    let mut samples = sum(sources, &gains);
    let skip = (skip * usize::from(CHANNELS)).min(samples.len());
    let loudness = loudness(&samples[skip..]);
    let gain_db = gain_db(loudness);
    let gain = linear(gain_db);
    for s in &mut samples {
        *s *= gain;
    }
    limit(&mut samples, CEILING);
    (samples, loudness, gain_db, levels)
}

/// Makes the Mix from `chunks` (raw stereo `f32` of `sources` sources side by side, from
/// [`mixed_frames`], continuous from the first), for a clip whose video starts at `start`: the
/// sources added together (made about as loud as each other first if `normalize_sources`), the
/// sum measured from the clip's start, turned up or down, limited, and encoded.
pub fn make(
    chunks: &[Packet],
    sources: usize,
    start: Timestamp,
    normalize_sources: bool,
) -> Result<Mix, String> {
    let first = chunks.first().map_or(start, |c| c.pts);
    let split = split(chunks, sources);
    let channels = usize::from(CHANNELS);
    // The frame the clip starts at: audio from before it is kept (the MP4 starts the track there),
    // but doesn't count toward how loud the clip is.
    let skip = (start.since(first).as_secs_f64() * f64::from(SAMPLE_RATE)).round() as usize;
    let (samples, loudness, gain_db, levels) = mix_samples(&split, skip, normalize_sources);
    drop(split);

    let mut encoder = AacEncoder::new()?;
    let mut packets = Vec::new();
    let mut bytes = Vec::with_capacity(ENCODE_FRAMES * BYTES_PER_FRAME);
    for (n, piece) in samples.chunks(ENCODE_FRAMES * channels).enumerate() {
        bytes.clear();
        bytes.extend(piece.iter().flat_map(|s| s.to_le_bytes()));
        packets.extend(encoder.encode(audio::frame_time(first, n * ENCODE_FRAMES), &bytes)?);
    }
    packets.extend(encoder.finish()?);
    Ok(Mix {
        packets,
        config: encoder.specific_config().to_vec(),
        loudness,
        gain_db,
        sources: levels,
    })
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;

    /// `seconds` of a 1 kHz tone at `amplitude`, in both channels.
    fn tone(seconds: f32, amplitude: f32) -> Vec<f32> {
        let frames = (seconds * SAMPLE_RATE as f32) as usize;
        (0..frames)
            .flat_map(|i| {
                let s = amplitude
                    * (i as f32 * 1000.0 * std::f32::consts::TAU / SAMPLE_RATE as f32).sin();
                [s, s]
            })
            .collect()
    }

    fn bytes(samples: &[f32]) -> Vec<u8> {
        samples.iter().flat_map(|s| s.to_le_bytes()).collect()
    }

    fn floats(bytes: &[u8]) -> Vec<f32> {
        bytes
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| f32::from_le_bytes(*b))
            .collect()
    }

    /// `seconds` of a `hz` tone at `amplitude`, in both channels.
    fn tone_at(seconds: f32, hz: f32, amplitude: f32) -> Vec<f32> {
        let frames = (seconds * SAMPLE_RATE as f32) as usize;
        (0..frames)
            .flat_map(|i| {
                let s =
                    amplitude * (i as f32 * hz * std::f32::consts::TAU / SAMPLE_RATE as f32).sin();
                [s, s]
            })
            .collect()
    }

    /// `amplitude` for a sine at `dbfs`.
    fn dbfs(dbfs: f32) -> f32 {
        10f32.powf(dbfs / 20.0)
    }

    /// Interleaved sources, as [`mixed_frames`] keeps them, in 10ms chunks from `origin`.
    fn chunks(sources: &[Vec<f32>], origin: Timestamp) -> Vec<Packet> {
        let frames = sources[0].len() / 2;
        let interleaved: Vec<f32> = (0..frames)
            .flat_map(|f| sources.iter().flat_map(move |s| [s[2 * f], s[2 * f + 1]]))
            .collect();
        interleaved
            .chunks(2 * 480 * sources.len())
            .enumerate()
            .map(|(i, chunk)| Packet {
                pts: audio::frame_time(origin, i * 480),
                keyframe: true,
                data: Arc::from(bytes(chunk)),
            })
            .collect()
    }

    #[test]
    fn keeps_the_mixed_sources_side_by_side() {
        // Three sources, a frame each: Desktop, an app, the microphone.
        let interleaved = bytes(&[0.1, 0.2, 0.4, 0.4, 0.25, -0.5, 0.3, 0.4, 0.0, 0.0, 0.5, 0.5]);
        assert_eq!(
            floats(&mixed_frames(&interleaved, 3, &[0, 2])),
            [0.1, 0.2, 0.25, -0.5, 0.3, 0.4, 0.5, 0.5]
        );
        assert_eq!(
            floats(&mixed_frames(&interleaved, 3, &[1])),
            [0.4, 0.4, 0.0, 0.0]
        );
        let kept = mixed_frames(&interleaved, 3, &[0, 2]);
        let packet = Packet {
            pts: Timestamp(0),
            keyframe: true,
            data: Arc::from(kept),
        };
        assert_eq!(
            split(&[packet], 2),
            [vec![0.1, 0.2, 0.3, 0.4], vec![0.25, -0.5, 0.5, 0.5]]
        );
    }

    #[test]
    fn adds_up_the_sources_with_their_gains() {
        let sources = [vec![0.1, 0.2, 0.3, 0.4], vec![0.25, -0.5, 0.5, 0.5]];
        assert_eq!(
            sum(&sources, &[1.0, 1.0]),
            [0.1 + 0.25, 0.2 - 0.5, 0.3 + 0.5, 0.4 + 0.5]
        );
        assert_eq!(sum(&sources, &[2.0, 0.0]), [0.2, 0.4, 0.6, 0.8]);
        assert!(sum(&[], &[]).is_empty());
    }

    #[test]
    fn measures_loudness() {
        // A 1 kHz tone at -20 dBFS in both channels is about -20 LUFS.
        let measured = loudness(&tone(5.0, 0.1)).unwrap();
        assert!((measured + 20.0).abs() < 0.5, "{measured}");
        assert_eq!(loudness(&vec![0.0; 96_000]), None);
    }

    #[test]
    fn measures_loudness_as_ebu_r128_defines_it() {
        // EBU Tech 3341's first two cases: a stereo 1 kHz sine at -23 and -33 dBFS measures -23
        // and -33 LUFS, to within 0.1 LU. And the one asked for: -20 dBFS, -20 LUFS.
        for level in [-20.0, -23.0, -33.0] {
            let measured = loudness(&tone_at(20.0, 1000.0, dbfs(level))).unwrap();
            assert!(
                (measured - f64::from(level)).abs() <= 0.1,
                "{level}: {measured}"
            );
        }
    }

    #[test]
    fn gates_out_silence_and_quiet_stretches() {
        // Silence on either side falls under the absolute gate (-70 LUFS) and doesn't count. (The
        // few blocks that straddle an edge are partly quiet and do: long enough, that's slight.)
        let padded = [
            vec![0.0; 2 * 48_000 * 5],
            tone_at(20.0, 1000.0, dbfs(-20.0)),
            vec![0.0; 2 * 48_000 * 5],
        ]
        .concat();
        let measured = loudness(&padded).unwrap();
        assert!((measured + 20.0).abs() <= 0.1, "{measured}");
        // EBU Tech 3341's third case: 10s at -36 dBFS either side of 60s at -23 dBFS. The quiet
        // stretches are more than 10 LU under the rest and fall under the relative gate.
        let quiet = tone_at(10.0, 1000.0, dbfs(-36.0));
        let gated = [quiet.clone(), tone_at(60.0, 1000.0, dbfs(-23.0)), quiet].concat();
        let measured = loudness(&gated).unwrap();
        assert!((measured + 23.0).abs() <= 0.1, "{measured}");
    }

    #[test]
    fn turns_the_mix_toward_the_target_but_not_too_far_up() {
        assert_eq!(gain_db(Some(-20.0)), 4.0);
        assert_eq!(gain_db(Some(-10.0)), -6.0);
        assert_eq!(gain_db(Some(-50.0)), MAX_GAIN_DB);
        assert_eq!(gain_db(None), 0.0);
    }

    #[test]
    fn turns_each_source_toward_the_same_level() {
        assert_eq!(source_gain_db(Some(-23.0)), 0.0);
        assert_eq!(source_gain_db(Some(-8.0)), -15.0);
        assert_eq!(source_gain_db(Some(-35.0)), 12.0);
        // Turned up at most MAX_SOURCE_GAIN_DB, down to SILENT_BELOW_LUFS itself...
        assert_eq!(source_gain_db(Some(-50.0)), MAX_SOURCE_GAIN_DB);
        assert_eq!(source_gain_db(Some(-60.0)), MAX_SOURCE_GAIN_DB);
        // ...and not at all under it, where it's only noise, or silence.
        assert_eq!(source_gain_db(Some(-65.0)), 0.0);
        assert_eq!(source_gain_db(None), 0.0);
    }

    #[test]
    fn leaves_silent_and_near_silent_sources_alone() {
        let silent = vec![0.0; 2 * 48_000 * 3];
        // About -66 LUFS: over the absolute gate, but only hiss.
        let hiss = tone_at(3.0, 1000.0, dbfs(-66.0));
        let game = tone_at(3.0, 1000.0, dbfs(-10.0));
        let levels = normalize(&[game, silent, hiss], 0);
        assert!((levels[0].gain_db + 13.0).abs() < 0.1, "{levels:?}");
        assert_eq!(
            levels[1],
            SourceLevel {
                loudness: None,
                gain_db: 0.0
            }
        );
        assert!(
            levels[2].loudness.unwrap() < SILENT_BELOW_LUFS,
            "{levels:?}"
        );
        assert_eq!(levels[2].gain_db, 0.0);
    }

    #[test]
    fn makes_a_loud_game_and_a_quiet_microphone_about_as_loud() {
        // The game at -8 LUFS, the microphone 30 LU under it, and the clip starting a second in
        // (before that, the microphone's much louder, which mustn't count).
        let game = tone_at(6.0, 1000.0, dbfs(-8.0));
        let mic = [
            tone_at(1.0, 1500.0, dbfs(-3.0)),
            tone_at(5.0, 1500.0, dbfs(-38.0)),
        ]
        .concat();
        let sources = [game, mic];
        let (_, _, _, levels) = mix_samples(&sources, 48_000, true);
        let after: Vec<f64> = sources
            .iter()
            .zip(&levels)
            .map(|(source, level)| {
                let turned: Vec<f32> = source[2 * 48_000..]
                    .iter()
                    .map(|s| s * linear(level.gain_db))
                    .collect();
                loudness(&turned).unwrap()
            })
            .collect();
        assert!((after[0] - SOURCE_TARGET_LUFS).abs() < 0.2, "{after:?}");
        assert!((after[1] - SOURCE_TARGET_LUFS).abs() < 0.2, "{after:?}");
        // Off, they're added as they are: the game drowns the microphone out.
        let (plain, _, _, none) = mix_samples(&sources, 48_000, false);
        assert!(none.is_empty());
        let mut expected = sum(&sources, &[1.0, 1.0]);
        let gain = linear(gain_db(loudness(&expected[2 * 48_000..])));
        for s in &mut expected {
            *s *= gain;
        }
        limit(&mut expected, CEILING);
        assert_eq!(plain, expected);
    }

    #[test]
    fn keeps_a_normalized_mix_under_the_ceiling() {
        // Two loud sources, both turned toward the same level, then the sum toward TARGET_LUFS.
        let a = tone_at(3.0, 1000.0, dbfs(-1.0));
        let b = tone_at(3.0, 1000.0, dbfs(-2.0));
        let (samples, loudness, _, _) = mix_samples(&[a, b], 0, true);
        let peak = samples.iter().fold(0f32, |m, s| m.max(s.abs()));
        assert!(peak <= CEILING + 1e-6, "{peak}");
        assert!(loudness.is_some());
    }

    #[test]
    fn limits_peaks_smoothly() {
        // A quiet tone, then a second twice the ceiling, then quiet again.
        let mut samples = [tone(1.0, 0.25), tone(1.0, 2.0 * CEILING), tone(1.0, 0.25)].concat();
        limit(&mut samples, CEILING);
        let peak = samples.iter().fold(0f32, |m, s| m.max(s.abs()));
        assert!(peak <= CEILING + 1e-6, "{peak}");
        // The loud part is turned down to the ceiling, not squashed below it.
        assert!(peak > CEILING * 0.99, "{peak}");
        // Well before the loud part, and once the limiter has let go after it, nothing changes.
        let before = tone(1.0, 0.25);
        assert_eq!(&samples[..2 * 40_000], &before[..2 * 40_000]);
        let after = 2 * (2 * 48_000 + 48_000 / 2);
        let expected = &before[after - 2 * 2 * 48_000..];
        let peak_after = samples[after..]
            .iter()
            .zip(expected)
            .fold(0f32, |m, (s, e)| m.max((s - e).abs()));
        assert!(peak_after < 1e-3, "{peak_after}");
    }

    #[test]
    fn limits_a_peak_at_the_very_start() {
        let mut samples = tone(0.1, 0.25);
        samples[0] = 1.0;
        samples[1] = -1.0;
        limit(&mut samples, CEILING);
        assert!(samples[0] <= CEILING, "{}", samples[0]);
        assert!(samples[1] >= -CEILING, "{}", samples[1]);
    }

    #[test]
    fn leaves_quiet_audio_alone() {
        let original = tone(1.0, 0.5);
        let mut samples = original.clone();
        limit(&mut samples, CEILING);
        assert_eq!(samples, original);
    }

    #[test]
    fn makes_the_mix_track_from_the_clips_start() {
        // Three seconds at -30 LUFS in 10ms chunks; the clip starts a second in.
        let samples = tone(3.0, 0.0316);
        let origin = Timestamp(1_000_000_000);
        let chunks = chunks(&[samples], origin);
        let start = audio::frame_time(origin, 48_000);
        let mix = make(&chunks, 1, start, false).unwrap();
        let measured = mix.loudness.unwrap();
        assert!((measured + 30.0).abs() < 0.5, "{measured}");
        assert_eq!(mix.gain_db, MAX_GAIN_DB);
        // The whole three seconds, timed from the first chunk: the MP4 starts it at the clip.
        assert!(
            (140..=144).contains(&mix.packets.len()),
            "{}",
            mix.packets.len()
        );
        assert_eq!(mix.packets[0].pts, origin);
        assert!(!mix.config.is_empty());
        assert!(mix.sources.is_empty());
    }

    #[test]
    fn makes_a_normalized_mix_track_from_several_sources() {
        let origin = Timestamp(1_000_000_000);
        let sources = [
            tone_at(3.0, 1000.0, dbfs(-8.0)),
            tone_at(3.0, 1500.0, dbfs(-48.0)),
        ];
        let mix = make(&chunks(&sources, origin), 2, origin, true).unwrap();
        assert_eq!(mix.sources.len(), 2);
        assert!(
            (mix.sources[0].gain_db + 15.0).abs() < 0.2,
            "{:?}",
            mix.sources
        );
        assert_eq!(mix.sources[1].gain_db, MAX_SOURCE_GAIN_DB);
        assert!(
            (140..=144).contains(&mix.packets.len()),
            "{}",
            mix.packets.len()
        );
    }
}
