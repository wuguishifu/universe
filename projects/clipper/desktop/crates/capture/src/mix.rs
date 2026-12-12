//! A clip's Mix track: the tracks [`audio::mixed_tracks`] picks, kept raw while recording (each
//! source's own samples, side by side), and added together when a clip is saved. The sum is
//! measured (EBU R128 integrated loudness, over the clip), turned toward [`TARGET_LUFS`], limited
//! so peaks stay under [`CEILING`], and encoded to AAC like the other tracks.
//!
//! With "Normalize volume" on, each source is first measured on its own and balanced against the
//! others before they're added (see [`balance`]): each is turned toward the average of their
//! loudnesses, at most [`MAX_SOURCE_SHIFT_DB`] either way, and a voice (the microphone) is put
//! [`VOICE_LIFT_LU`] over that, so speech sits on top of the game rather than level with it. A
//! voice that's turned up is [`gate`]d first, so the hiss between words isn't turned up with it.
//!
//! With "Voice isolation" on, a voice's background noise is taken out before any of that (see
//! [`crate::voice`]), so it's the voice that's measured and turned up, not its noise.
//! Only the Mix is changed: each source's own track is encoded as it's captured (see
//! [`crate::audio_encode::AacSink`]).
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
use crate::voice;
use crate::{Packet, Timestamp};

/// How loud a clip's mix is made: -16 LUFS, as for most streaming and social sites.
pub const TARGET_LUFS: f64 = -16.0;
/// The most a mix is turned up. Quiet clips stay quiet rather than having their noise floor
/// turned up to full loudness, and silent ones stay silent.
pub const MAX_GAIN_DB: f64 = 12.0;
/// The most a source is turned up or down to meet the others, with "Normalize volume" on: two
/// sources up to twice this apart end up level. Further apart, the quiet one is most likely only
/// noise, or something nobody meant to be heard.
pub const MAX_SOURCE_SHIFT_DB: f64 = 20.0;
/// How far over the others a voice (the microphone) is put, with "Normalize volume" on: commentary
/// sits a little on top of the game rather than level with it.
pub const VOICE_LIFT_LU: f64 = 4.0;
/// A source measured quieter than this (or not at all: below the -70 LUFS absolute gate) is
/// only noise, or silence: it's left as it is, and doesn't count toward the others' average.
pub const SILENT_BELOW_LUFS: f64 = -65.0;
/// The gate's blocks: 10ms.
const GATE_BLOCK: usize = SAMPLE_RATE as usize / 100;
/// The gate opens for anything this far over a voice's noise floor...
const GATE_OVER_NOISE_DB: f64 = 8.0;
/// ...but always for anything within this of the voice's own loudness, so a voice with no quiet
/// gaps (no noise floor to find) isn't cut.
const GATE_UNDER_VOICE_DB: f64 = 12.0;
/// How long the gate stays open after the voice drops under it (so word endings and short
/// pauses aren't cut), and how early it opens (so a word's start isn't): 200ms and 20ms.
const GATE_HOLD_BLOCKS: usize = 20;
const GATE_EARLY_BLOCKS: usize = 2;
/// How quickly the gate opens and closes: 5ms and 80ms to get most of the way.
const GATE_ATTACK_SECONDS: f64 = 0.005;
const GATE_RELEASE_SECONDS: f64 = 0.08;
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
pub fn sum<S: AsRef<[f32]>>(sources: &[S], gains: &[f32]) -> Vec<f32> {
    let Some(first) = sources.first() else {
        return Vec::new();
    };
    (0..first.as_ref().len())
        .map(|i| {
            sources
                .iter()
                .zip(gains)
                .map(|(source, gain)| source.as_ref()[i] * gain)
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

/// The most the Mix is turned up after its sources were balanced: [`MAX_GAIN_DB`], plus however
/// far the most turned-down source went down, as that's only making room for the others rather
/// than the clip being quiet.
pub fn balanced_max_gain_db(levels: &[SourceLevel]) -> f64 {
    let down = levels.iter().fold(0f64, |m, l| m.max(-l.gain_db));
    MAX_GAIN_DB + down
}

/// The gains (dB) that balance sources measured at `loudness` (each a voice or not, by `voices`):
/// each is turned toward the average loudness of those that aren't silent (see
/// [`SILENT_BELOW_LUFS`]), a voice to [`VOICE_LIFT_LU`] over it if anything else is playing, and
/// none more than [`MAX_SOURCE_SHIFT_DB`] either way. Silent and unmeasured sources are left as
/// they are.
pub fn balance(loudness: &[Option<f64>], voices: &[bool]) -> Vec<f64> {
    let audible = |l: &Option<f64>| l.filter(|l| *l >= SILENT_BELOW_LUFS);
    let heard: Vec<(f64, bool)> = loudness
        .iter()
        .zip(voices.iter().copied().chain(std::iter::repeat(false)))
        .filter_map(|(l, voice)| audible(l).map(|l| (l, voice)))
        .collect();
    if heard.is_empty() {
        return vec![0.0; loudness.len()];
    }
    let average = heard.iter().map(|(l, _)| l).sum::<f64>() / heard.len() as f64;
    let others = heard.iter().any(|(_, voice)| !voice);
    loudness
        .iter()
        .zip(voices.iter().copied().chain(std::iter::repeat(false)))
        .map(|(l, voice)| match audible(l) {
            Some(l) => {
                let lift = if voice && others { VOICE_LIFT_LU } else { 0.0 };
                (average + lift - l).clamp(-MAX_SOURCE_SHIFT_DB, MAX_SOURCE_SHIFT_DB)
            }
            None => 0.0,
        })
        .collect()
}

/// Stereo `samples` of a voice measured at `loudness`, with what's under the gate turned down by
/// `range_db`: the stretches between words, which hold only the microphone's noise floor. The
/// noise floor is the level 10% of its 10ms blocks are under (digital silence aside); the gate
/// opens a little over it (see [`GATE_OVER_NOISE_DB`], [`GATE_UNDER_VOICE_DB`]), early and held
/// open a while, and fades rather than switching.
pub fn gate(samples: &[f32], loudness: f64, range_db: f64) -> Vec<f32> {
    let channels = usize::from(CHANNELS);
    if range_db <= 0.0 {
        return samples.to_vec();
    }
    let levels: Vec<f64> = samples
        .chunks(GATE_BLOCK * channels)
        .map(|block| {
            let power =
                block.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>() / block.len() as f64;
            10.0 * power.log10()
        })
        .collect();
    let mut sorted: Vec<f64> = levels.iter().copied().filter(|l| l.is_finite()).collect();
    if sorted.is_empty() {
        return samples.to_vec();
    }
    sorted.sort_by(f64::total_cmp);
    let floor = sorted[sorted.len() / 10];
    let threshold = (floor + GATE_OVER_NOISE_DB).min(loudness - GATE_UNDER_VOICE_DB);
    let loud: Vec<bool> = levels.iter().map(|l| *l >= threshold).collect();
    let blocks = loud.len();
    // Open where any block from GATE_HOLD_BLOCKS before to GATE_EARLY_BLOCKS after is loud.
    let mut open = vec![false; blocks];
    let mut last_loud: Option<usize> = None;
    let mut next_loud: Option<usize> = None;
    let mut ahead = vec![None; blocks];
    for b in (0..blocks).rev() {
        if loud[b] {
            next_loud = Some(b);
        }
        ahead[b] = next_loud;
    }
    for b in 0..blocks {
        if loud[b] {
            last_loud = Some(b);
        }
        let held = last_loud.is_some_and(|l| b - l <= GATE_HOLD_BLOCKS);
        let early = ahead[b].is_some_and(|n| n - b <= GATE_EARLY_BLOCKS);
        open[b] = held || early;
    }
    let closed = linear(-range_db);
    let rate = f64::from(SAMPLE_RATE);
    let attack = (-1.0 / (GATE_ATTACK_SECONDS * rate)).exp() as f32;
    let release = (-1.0 / (GATE_RELEASE_SECONDS * rate)).exp() as f32;
    let mut gain = if open.first().copied().unwrap_or(true) {
        1.0
    } else {
        closed
    };
    let mut out = Vec::with_capacity(samples.len());
    for (i, frame) in samples.chunks_exact(channels).enumerate() {
        let target = if open[i / GATE_BLOCK] { 1.0 } else { closed };
        let k = if target > gain { attack } else { release };
        gain = target + (gain - target) * k;
        out.extend(frame.iter().map(|s| s * gain));
    }
    out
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
    /// Whether it's a voice: put a little over the others, and gated when turned up.
    pub voice: bool,
}

/// How loud each of `sources` is, measured from frame `skip`, and the gain that balances it
/// against the others (see [`balance`]). `voices` says which are voices.
pub fn normalize(sources: &[Vec<f32>], skip: usize, voices: &[bool]) -> Vec<SourceLevel> {
    let channels = usize::from(CHANNELS);
    let loudness: Vec<Option<f64>> = sources
        .iter()
        .map(|samples| loudness(&samples[(skip * channels).min(samples.len())..]))
        .collect();
    let gains = balance(&loudness, voices);
    loudness
        .into_iter()
        .zip(gains)
        .enumerate()
        .map(|(i, (loudness, gain_db))| SourceLevel {
            loudness,
            gain_db,
            voice: voices.get(i).copied().unwrap_or(false),
        })
        .collect()
}

/// The Mix's samples, before they're encoded: `sources` added together (balanced against each
/// other first if `normalize_sources`, with those `voices` marks put over the rest and gated),
/// then the sum measured from frame `skip`, turned toward [`TARGET_LUFS`] and limited.
pub fn mix_samples(
    sources: &[Vec<f32>],
    skip: usize,
    normalize_sources: bool,
    voices: &[bool],
) -> (Vec<f32>, Option<f64>, f64, Vec<SourceLevel>) {
    let (mut samples, max_gain_db, levels) = if normalize_sources {
        let levels = normalize(sources, skip, voices);
        let gated: Vec<Option<Vec<f32>>> = sources
            .iter()
            .zip(&levels)
            .map(|(samples, level)| match level.loudness {
                Some(l) if level.voice && level.gain_db > 0.0 => {
                    Some(gate(samples, l, level.gain_db))
                }
                _ => None,
            })
            .collect();
        let inputs: Vec<&[f32]> = sources
            .iter()
            .zip(&gated)
            .map(|(s, g)| g.as_deref().unwrap_or(s))
            .collect();
        let gains: Vec<f32> = levels.iter().map(|l| linear(l.gain_db)).collect();
        (sum(&inputs, &gains), balanced_max_gain_db(&levels), levels)
    } else {
        (
            sum(sources, &vec![1.0; sources.len()]),
            MAX_GAIN_DB,
            Vec::new(),
        )
    };
    let skip = (skip * usize::from(CHANNELS)).min(samples.len());
    let loudness = loudness(&samples[skip..]);
    let gain_db = loudness.map_or(0.0, |l| (TARGET_LUFS - l).min(max_gain_db));
    let gain = linear(gain_db);
    for s in &mut samples {
        *s *= gain;
    }
    limit(&mut samples, CEILING);
    (samples, loudness, gain_db, levels)
}

/// Makes the Mix from `chunks` (raw stereo `f32` of `sources` sources side by side, from
/// [`mixed_frames`], continuous from the first), for a clip whose video starts at `start`: the
/// sources added together (the `voices` with their noise taken out first at `isolation`'s strength,
/// and all of them balanced against each other if `normalize_sources`, the voices put on top),
/// the sum measured from the clip's start, turned up or down, limited, and encoded.
pub fn make(
    chunks: &[Packet],
    sources: usize,
    start: Timestamp,
    normalize_sources: bool,
    isolation: Option<voice::Strength>,
    voices: &[bool],
) -> Result<Mix, String> {
    let first = chunks.first().map_or(start, |c| c.pts);
    let mut split = split(chunks, sources);
    if let Some(strength) = isolation {
        isolate(&mut split, voices, strength);
    }
    let channels = usize::from(CHANNELS);
    // The frame the clip starts at: audio from before it is kept (the MP4 starts the track there),
    // but doesn't count toward how loud the clip is.
    let skip = (start.since(first).as_secs_f64() * f64::from(SAMPLE_RATE)).round() as usize;
    let (samples, loudness, gain_db, levels) = mix_samples(&split, skip, normalize_sources, voices);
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

/// `sources` with the noise taken out of those `voices` marks, at `strength`. A voice that can't
/// be cleaned is left as it is: a noisy voice is better than no clip.
fn isolate(sources: &mut [Vec<f32>], voices: &[bool], strength: voice::Strength) {
    for (samples, _) in sources
        .iter_mut()
        .zip(voices)
        .filter(|(samples, voice)| **voice && !samples.is_empty())
    {
        let started = std::time::Instant::now();
        let limit_db = strength.limit_db(samples);
        match voice::isolate(samples, limit_db) {
            Ok(clean) => {
                *samples = clean;
                tracing::debug!(
                    seconds = samples.len() as f64 / f64::from(CHANNELS) / f64::from(SAMPLE_RATE),
                    ?strength,
                    limit_db,
                    took_ms = started.elapsed().as_millis() as u64,
                    "isolated a voice"
                );
            }
            Err(e) => tracing::warn!("{e}; mixing the voice as it was"),
        }
    }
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
        assert!(sum::<Vec<f32>>(&[], &[]).is_empty());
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
    fn balances_sources_around_their_average() {
        // Two sources 30 LU apart meet in the middle.
        let gains = balance(&[Some(-10.0), Some(-40.0)], &[false, false]);
        assert_eq!(gains, [-15.0, 15.0]);
        // The average is of every source that's heard.
        let gains = balance(&[Some(-10.0), Some(-20.0), Some(-30.0)], &[false; 3]);
        assert_eq!(gains, [-10.0, 0.0, 10.0]);
        // None moves more than MAX_SOURCE_SHIFT_DB either way.
        let gains = balance(&[Some(-10.0), Some(-60.0)], &[false, false]);
        assert_eq!(gains, [-MAX_SOURCE_SHIFT_DB, MAX_SOURCE_SHIFT_DB]);
        // One source on its own is left as it is (the Mix's own gain takes care of it).
        assert_eq!(balance(&[Some(-30.0)], &[false]), [0.0]);
    }

    #[test]
    fn puts_a_voice_over_the_others() {
        // A loud game and a quiet microphone: the voice ends up VOICE_LIFT_LU over the game.
        let gains = balance(&[Some(-20.0), Some(-44.0)], &[false, true]);
        assert_eq!(gains, [-12.0, 12.0 + VOICE_LIFT_LU]);
        // And a quiet game under a loud microphone the same.
        let gains = balance(&[Some(-50.0), Some(-24.0)], &[false, true]);
        assert_eq!(gains, [13.0, -13.0 + VOICE_LIFT_LU]);
        // With nothing else playing, there's nothing to be over.
        assert_eq!(balance(&[None, Some(-30.0)], &[false, true]), [0.0, 0.0]);
    }

    #[test]
    fn leaves_silent_and_near_silent_sources_alone() {
        // Silent or only hiss: not turned up, and not counted in the others' average.
        let gains = balance(&[Some(-20.0), None, Some(-68.0), Some(-30.0)], &[false; 4]);
        assert_eq!(gains, [-5.0, 0.0, 0.0, 5.0]);
        assert_eq!(balance(&[None, Some(-70.0)], &[false, true]), [0.0, 0.0]);

        let silent = vec![0.0; 2 * 48_000 * 3];
        // About -68 LUFS: over the absolute gate, but only hiss.
        let hiss = tone_at(3.0, 1000.0, dbfs(-68.0));
        let game = tone_at(3.0, 1000.0, dbfs(-10.0));
        let levels = normalize(&[game, silent, hiss], 0, &[false, false, true]);
        assert_eq!(levels[0].gain_db, 0.0, "{levels:?}");
        assert_eq!(
            levels[1],
            SourceLevel {
                loudness: None,
                gain_db: 0.0,
                voice: false,
            }
        );
        assert!(
            levels[2].loudness.unwrap() < SILENT_BELOW_LUFS,
            "{levels:?}"
        );
        assert_eq!(levels[2].gain_db, 0.0);
        assert!(levels[2].voice);
    }

    /// How loud each of `sources` is from frame `skip`, turned by its level's gain.
    fn after(sources: &[Vec<f32>], levels: &[SourceLevel], skip: usize) -> Vec<f64> {
        sources
            .iter()
            .zip(levels)
            .map(|(source, level)| {
                let turned: Vec<f32> = source[2 * skip..]
                    .iter()
                    .map(|s| s * linear(level.gain_db))
                    .collect();
                loudness(&turned).unwrap()
            })
            .collect()
    }

    #[test]
    fn puts_a_quiet_microphone_over_a_loud_game() {
        // The game at -8 LUFS, the microphone 30 LU under it, and the clip starting a second in
        // (before that, the microphone's much louder, which mustn't count).
        let game = tone_at(6.0, 1000.0, dbfs(-8.0));
        let mic = [
            tone_at(1.0, 1500.0, dbfs(-3.0)),
            tone_at(5.0, 1500.0, dbfs(-38.0)),
        ]
        .concat();
        let sources = [game, mic];
        let (_, _, _, levels) = mix_samples(&sources, 48_000, true, &[false, true]);
        let after = after(&sources, &levels, 48_000);
        assert!(
            (after[1] - after[0] - VOICE_LIFT_LU).abs() < 0.2,
            "{after:?}"
        );
        // Off, they're added as they are: the game drowns the microphone out.
        let (plain, _, _, none) = mix_samples(&sources, 48_000, false, &[false, true]);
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
    fn turns_a_balanced_mix_back_up() {
        // The game turned down 17 dB to meet a quiet microphone: the Mix may come back up by
        // that much on top of MAX_GAIN_DB, so the clip still ends up at TARGET_LUFS.
        let game = tone_at(6.0, 1000.0, dbfs(-24.0));
        let mic = tone_at(6.0, 1500.0, dbfs(-58.0));
        let (samples, _, gain_db, levels) = mix_samples(&[game, mic], 0, true, &[false, true]);
        assert!(levels[0].gain_db < -15.0, "{levels:?}");
        assert!(gain_db > MAX_GAIN_DB, "{gain_db}");
        let measured = loudness(&samples).unwrap();
        assert!((measured - TARGET_LUFS).abs() < 0.5, "{measured}");
        assert_eq!(
            balanced_max_gain_db(&levels),
            MAX_GAIN_DB - levels[0].gain_db
        );
    }

    #[test]
    fn keeps_a_normalized_mix_under_the_ceiling() {
        // Two loud sources, balanced, then the sum turned toward TARGET_LUFS.
        let a = tone_at(3.0, 1000.0, dbfs(-1.0));
        let b = tone_at(3.0, 1000.0, dbfs(-2.0));
        let (samples, loudness, _, _) = mix_samples(&[a, b], 0, true, &[false, true]);
        let peak = samples.iter().fold(0f32, |m, s| m.max(s.abs()));
        assert!(peak <= CEILING + 1e-6, "{peak}");
        assert!(loudness.is_some());
    }

    /// Speech-like: `words` bursts of a tone at `voice` dBFS, 300ms each with 800ms gaps, over
    /// a noise floor at `noise` dBFS throughout.
    fn talking(words: usize, voice: f32, noise: f32) -> Vec<f32> {
        let mut seed = 1u32;
        let mut out = Vec::new();
        for w in 0..2 * words {
            let burst = if w % 2 == 0 {
                tone_at(0.3, 300.0, dbfs(voice))
            } else {
                vec![0.0; 2 * 48 * 800]
            };
            for pair in burst.as_chunks::<2>().0 {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let n = dbfs(noise) * ((seed >> 8) as f32 / (1u32 << 24) as f32 * 2.0 - 1.0);
                out.extend([pair[0] + n, pair[1] + n]);
            }
        }
        out
    }

    fn rms_db(samples: &[f32]) -> f64 {
        let power =
            samples.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>() / samples.len() as f64;
        10.0 * power.log10()
    }

    #[test]
    fn gates_the_noise_between_words() {
        let voice = talking(6, -30.0, -60.0);
        let l = loudness(&voice).unwrap();
        let gated = gate(&voice, l, 15.0);
        // Mid-gap (well past the hold) the noise is turned down by the range...
        let gap = 2 * (700 * 48)..2 * (1050 * 48);
        let down = rms_db(&voice[gap.clone()]) - rms_db(&gated[gap]);
        assert!((down - 15.0).abs() < 1.0, "{down}");
        // ...and the words themselves are left alone.
        let word = 2 * (1120 * 48)..2 * (1380 * 48);
        let changed = (rms_db(&voice[word.clone()]) - rms_db(&gated[word])).abs();
        assert!(changed < 0.1, "{changed}");
        // Nothing to turn down, nothing changes.
        assert_eq!(gate(&voice, l, 0.0), voice);
    }

    #[test]
    fn keeps_a_voice_with_no_gaps_whole() {
        // A steady voice has no quieter noise floor to find: the gate stays open.
        let voice = tone_at(3.0, 300.0, dbfs(-30.0));
        let l = loudness(&voice).unwrap();
        let gated = gate(&voice, l, 20.0);
        let changed = (rms_db(&voice) - rms_db(&gated)).abs();
        assert!(changed < 0.1, "{changed}");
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
        let mix = make(&chunks, 1, start, false, None, &[false]).unwrap();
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
            tone_at(3.0, 1000.0, dbfs(-48.0)),
        ];
        let mix = make(
            &chunks(&sources, origin),
            2,
            origin,
            true,
            None,
            &[false, true],
        )
        .unwrap();
        assert_eq!(mix.sources.len(), 2);
        // 40 LU apart, plus the voice's lift: both as far as they go.
        assert_eq!(mix.sources[0].gain_db, -MAX_SOURCE_SHIFT_DB);
        assert_eq!(mix.sources[1].gain_db, MAX_SOURCE_SHIFT_DB);
        assert!(mix.sources[1].voice);
        assert!(
            (140..=144).contains(&mix.packets.len()),
            "{}",
            mix.packets.len()
        );
    }

    #[test]
    fn isolates_only_the_voices() {
        // A game and a hissing microphone: the hiss comes out of the microphone, and the game,
        // which isn't a voice, is left exactly as it was.
        let game = tone_at(2.0, 440.0, dbfs(-20.0));
        let mut state = 0x9e37_79b9_u32;
        let mic: Vec<f32> = (0..game.len() / 2)
            .flat_map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                let s = (state as f32 / u32::MAX as f32 * 2.0 - 1.0) * dbfs(-40.0);
                [s, s]
            })
            .collect();
        let mut sources = vec![game.clone(), mic.clone(), Vec::new()];
        isolate(&mut sources, &[false, true, true], voice::Strength::Auto);
        assert_eq!(sources[0], game);
        assert_eq!(sources[1].len(), mic.len());
        let settled = SAMPLE_RATE as usize;
        assert!(rms_db(&sources[1][settled..]) < rms_db(&mic[settled..]) - 20.0);
        assert!(sources[2].is_empty());
    }
}
