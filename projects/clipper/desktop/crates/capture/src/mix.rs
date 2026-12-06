//! A clip's Mix track: the tracks [`audio::mixed_tracks`] picks, added together while recording
//! and kept as raw samples, then made into a track when a clip is saved. It's measured (EBU R128
//! integrated loudness, over the clip), turned toward [`TARGET_LUFS`], limited so peaks stay
//! under [`CEILING`], and encoded to AAC like the other tracks.
//!
//! The samples are kept rather than encoded as they come because the gain depends on the whole
//! clip: about 23 MB a minute, in a [`ReplayBuffer`] of chunks as audio capture hands them over.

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
/// The highest a sample goes after the limiter: -1 dBFS.
pub const CEILING: f32 = 0.891;
/// How far ahead the limiter looks, so it's turned down by the time a peak arrives rather than
/// cutting it off: 5ms.
const LOOKAHEAD: usize = SAMPLE_RATE as usize / 200;
/// How quickly the limiter lets go after a peak: 50ms to get most of the way back.
const RELEASE_SECONDS: f64 = 0.05;
/// Frames encoded at a time.
const ENCODE_FRAMES: usize = SAMPLE_RATE as usize;

/// The tracks picked by `mixed` (indexes into the sources), added together, from an interleaved
/// stream of `sources` sources (see [`audio::AudioSink`]): one stereo `f32` frame per frame.
pub fn mix_frames(interleaved: &[u8], sources: usize, mixed: &[usize]) -> Vec<u8> {
    let mut out = Vec::with_capacity(interleaved.len() / sources.max(1));
    for frame in interleaved.chunks_exact(BYTES_PER_FRAME * sources) {
        for channel in 0..usize::from(CHANNELS) {
            let sum: f32 = mixed
                .iter()
                .map(|&source| {
                    let at = source * BYTES_PER_FRAME + channel * 4;
                    f32::from_le_bytes(frame[at..at + 4].try_into().unwrap())
                })
                .sum();
            out.extend_from_slice(&sum.to_le_bytes());
        }
    }
    out
}

/// The integrated loudness of stereo `samples`, in LUFS; `None` if it's silent (or too short to
/// measure).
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
    pub loudness: Option<f64>,
    pub gain_db: f64,
}

/// Makes the Mix from `chunks` (raw stereo `f32`, from [`mix_frames`], continuous from the
/// first), for a clip whose video starts at `start`: measured from there, turned up or down,
/// limited, and encoded.
pub fn make(chunks: &[Packet], start: Timestamp) -> Result<Mix, String> {
    let first = chunks.first().map_or(start, |c| c.pts);
    let mut samples: Vec<f32> =
        Vec::with_capacity(chunks.iter().map(|c| c.data.len()).sum::<usize>() / 4);
    for chunk in chunks {
        samples.extend(
            chunk
                .data
                .as_chunks::<4>()
                .0
                .iter()
                .map(|b| f32::from_le_bytes(*b)),
        );
    }
    let channels = usize::from(CHANNELS);
    // The frame the clip starts at: audio from before it is kept (the MP4 starts the track there),
    // but doesn't count toward how loud the clip is.
    let skip = (start.since(first).as_secs_f64() * f64::from(SAMPLE_RATE)).round() as usize;
    let skip = skip.min(samples.len() / channels) * channels;
    let loudness = loudness(&samples[skip..]);
    let gain_db = gain_db(loudness);
    let gain = 10f64.powf(gain_db / 20.0) as f32;
    for s in &mut samples {
        *s *= gain;
    }
    limit(&mut samples, CEILING);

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

    #[test]
    fn adds_up_the_mixed_sources() {
        // Three sources, a frame each: Desktop, an app, the microphone.
        let interleaved = bytes(&[0.1, 0.2, 0.4, 0.4, 0.25, -0.5, 0.3, 0.4, 0.0, 0.0, 0.5, 0.5]);
        assert_eq!(
            floats(&mix_frames(&interleaved, 3, &[0, 2])),
            [0.1 + 0.25, 0.2 - 0.5, 0.3 + 0.5, 0.4 + 0.5]
        );
        assert_eq!(
            floats(&mix_frames(&interleaved, 3, &[1])),
            [0.4, 0.4, 0.0, 0.0]
        );
    }

    #[test]
    fn measures_loudness() {
        // A 1 kHz tone at -20 dBFS in both channels is about -20 LUFS.
        let measured = loudness(&tone(5.0, 0.1)).unwrap();
        assert!((measured + 20.0).abs() < 0.5, "{measured}");
        assert_eq!(loudness(&vec![0.0; 96_000]), None);
    }

    #[test]
    fn turns_the_mix_toward_the_target_but_not_too_far_up() {
        assert_eq!(gain_db(Some(-20.0)), 4.0);
        assert_eq!(gain_db(Some(-10.0)), -6.0);
        assert_eq!(gain_db(Some(-50.0)), MAX_GAIN_DB);
        assert_eq!(gain_db(None), 0.0);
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
        let chunks: Vec<Packet> = samples
            .chunks(2 * 480)
            .enumerate()
            .map(|(i, chunk)| Packet {
                pts: audio::frame_time(origin, i * 480),
                keyframe: true,
                data: Arc::from(bytes(chunk)),
            })
            .collect();
        let start = audio::frame_time(origin, 48_000);
        let mix = make(&chunks, start).unwrap();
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
    }
}
