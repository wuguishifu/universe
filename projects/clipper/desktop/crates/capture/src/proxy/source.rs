//! The original, as FFmpeg reads it: which tracks the proxy takes, what their codecs need to
//! decode them, and where each sample is on FFmpeg's timeline.
//!
//! Cuts are made from the original with FFmpeg (`-ss`), so a time in the proxy has to be the same
//! time FFmpeg sees in the original. FFmpeg plays each track by its edit list (an empty edit
//! delays the track; a skip starts it partway into its first samples, as AAC's priming does) and
//! then moves the whole file so its earliest track starts at 0. Media Foundation's own reader
//! applies edit lists only roughly (it clamps what's skipped to 0 rather than dropping it), so the
//! samples are read here and their times worked out the way FFmpeg does.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};

use crate::Timestamp;
use crate::cut::{Movie, SourceSample, SourceTrack, find};

const TICKS: i64 = Timestamp::TICKS_PER_SECOND;

/// Where one track's samples are on FFmpeg's timeline.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Timeline {
    pub timescale: u32,
    /// When the track starts playing in the movie (its empty edits), in [`Timestamp`] ticks.
    pub empty: i64,
    /// Where in its media it starts playing, in its timescale.
    pub skip: i64,
    /// The file's start (its earliest track's), which FFmpeg makes 0, in ticks.
    pub origin: i64,
}

impl Timeline {
    /// When a sample shown at `media` (in the track's timescale) is shown, in ticks from the
    /// file's start as FFmpeg sees it.
    pub fn at(&self, media: i64) -> i64 {
        self.empty + rescale(media - self.skip, TICKS, i64::from(self.timescale)) - self.origin
    }

    /// `media` (in the track's timescale) in ticks, for decoders' sample times.
    pub fn ticks(&self, media: i64) -> i64 {
        rescale(media, TICKS, i64::from(self.timescale))
    }

    /// Ticks of decoder sample time back in the track's timescale.
    pub fn media(&self, ticks: i64) -> i64 {
        rescale(ticks, i64::from(self.timescale), TICKS)
    }
}

/// `value * num / den`, rounded to the nearest (halves away from zero), without overflowing.
pub fn rescale(value: i64, num: i64, den: i64) -> i64 {
    let product = i128::from(value) * i128::from(num);
    let den = i128::from(den);
    let half = den / 2;
    (if product >= 0 {
        (product + half) / den
    } else {
        (product - half) / den
    }) as i64
}

/// When a track starts playing as FFmpeg reports it (its `start_time`), in ticks from the
/// movie's start: the first sample still playing when its edit starts, from where it does.
fn start(track: &SourceTrack, movie_timescale: u32) -> Option<i64> {
    // A timescale of 0 is a broken file; taken as 1, as the timelines do, rather than dividing
    // by it.
    let empty = rescale(track.empty as i64, TICKS, i64::from(movie_timescale.max(1)));
    let first = track
        .samples
        .iter()
        .map(shown)
        .filter(|&(at, end)| end > track.skip || at >= track.skip)
        .map(|(at, _)| at.max(track.skip))
        .min()?;
    Some(empty + rescale(first - track.skip, TICKS, i64::from(track.timescale.max(1))))
}

/// When a sample is shown and stops being shown, in its track's timescale.
pub fn shown(sample: &SourceSample) -> (i64, i64) {
    let at = sample.time + i64::from(sample.composition);
    (at, at + i64::from(sample.duration))
}

/// The tracks of the original the proxy is made from.
pub struct Source<'a> {
    pub video: &'a SourceTrack,
    pub video_timeline: Timeline,
    /// The first audio track (the recorder's mix), if there's one.
    pub audio: Option<(&'a SourceTrack, Timeline)>,
}

impl<'a> Source<'a> {
    pub fn new(movie: &'a Movie) -> Result<Self, String> {
        let origin = movie
            .tracks
            .iter()
            .filter_map(|t| start(t, movie.timescale))
            .min()
            .unwrap_or(0);
        let timeline = |track: &SourceTrack| Timeline {
            timescale: track.timescale.max(1),
            empty: rescale(track.empty as i64, TICKS, i64::from(movie.timescale.max(1))),
            skip: track.skip,
            origin,
        };
        let video = movie
            .tracks
            .iter()
            .find(|t| &t.handler == b"vide" && !t.samples.is_empty())
            .ok_or("The recording has no video")?;
        let audio = movie
            .tracks
            .iter()
            .find(|t| &t.handler == b"soun" && !t.samples.is_empty())
            .map(|t| (t, timeline(t)));
        Ok(Self {
            video,
            video_timeline: timeline(video),
            audio,
        })
    }
}

/// Reads samples' bytes from the original.
pub fn read_sample(file: &mut File, sample: &SourceSample) -> Result<Vec<u8>, String> {
    let mut data = vec![0; sample.size as usize];
    file.seek(SeekFrom::Start(sample.offset))
        .and_then(|_| file.read_exact(&mut data))
        .map_err(|e| format!("Couldn't read the recording: {e}"))?;
    Ok(data)
}

/// What an H.264 decoder needs from an `avc1` sample entry.
#[derive(Debug, PartialEq)]
pub struct AvcConfig {
    /// Bytes before each NAL unit in a sample saying how long it is.
    pub length_size: usize,
    /// The SPSs and PPSs, as Annex B (each after a start code).
    pub parameter_sets: Vec<u8>,
}

/// The `avcC` of an `avc1` (or `avc3`) sample entry, whole.
pub fn avc_config(entry: &[u8]) -> Result<AvcConfig, String> {
    let kind = entry.get(4..8).unwrap_or_default();
    if kind != b"avc1" && kind != b"avc3" {
        return Err(format!(
            "The recording's video isn't H.264 ({})",
            String::from_utf8_lossy(kind)
        ));
    }
    // The box header, then 78 bytes of visual sample entry before its own boxes.
    let avcc = entry
        .get(8 + 78..)
        .and_then(|boxes| find(boxes, &[b"avcC"]))
        .ok_or("The recording's video has no H.264 configuration")?;
    let short = || "The recording's H.264 configuration is cut short".to_string();
    let length_size = usize::from(avcc.get(4).ok_or_else(short)? & 3) + 1;
    let mut at = 5;
    let mut parameter_sets = Vec::new();
    for mask in [0x1f, 0xff] {
        let count = avcc.get(at).ok_or_else(short)? & mask;
        at += 1;
        for _ in 0..count {
            let len = usize::from(u16::from_be_bytes(
                avcc.get(at..at + 2).ok_or_else(short)?.try_into().unwrap(),
            ));
            let set = avcc.get(at + 2..at + 2 + len).ok_or_else(short)?;
            parameter_sets.extend_from_slice(&[0, 0, 0, 1]);
            parameter_sets.extend_from_slice(set);
            at += 2 + len;
        }
    }
    Ok(AvcConfig {
        length_size,
        parameter_sets,
    })
}

/// A sample (length-prefixed NAL units) as Annex B, with the parameter sets before it if
/// `parameter_sets` isn't empty.
pub fn to_annex_b(sample: &[u8], length_size: usize, parameter_sets: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(parameter_sets.len() + sample.len() + 16);
    out.extend_from_slice(parameter_sets);
    let mut at = 0;
    while at + length_size <= sample.len() {
        let len = sample[at..at + length_size]
            .iter()
            .fold(0usize, |len, &b| (len << 8) | usize::from(b));
        at += length_size;
        let Some(nal) = sample.get(at..at + len) else {
            break;
        };
        out.extend_from_slice(&[0, 0, 0, 1]);
        out.extend_from_slice(nal);
        at += len;
    }
    out
}

/// What an AAC decoder needs from an `mp4a` sample entry.
#[derive(Debug, PartialEq)]
pub struct AacConfig {
    /// The `AudioSpecificConfig`.
    pub specific: Vec<u8>,
    pub sample_rate: u32,
    pub channels: u16,
}

/// The `AudioSpecificConfig` in an `mp4a` sample entry's `esds`, whole entry given.
pub fn aac_config(entry: &[u8]) -> Result<AacConfig, String> {
    let kind = entry.get(4..8).unwrap_or_default();
    if kind != b"mp4a" {
        return Err(format!(
            "The recording's audio isn't AAC ({})",
            String::from_utf8_lossy(kind)
        ));
    }
    // The box header, then 28 bytes of audio sample entry before its own boxes; `esds` is a full
    // box (4 bytes of version and flags), then the ES descriptor.
    let esds = entry
        .get(8 + 28..)
        .and_then(|boxes| find(boxes, &[b"esds"]))
        .and_then(|esds| esds.get(4..))
        .ok_or("The recording's audio has no AAC configuration")?;
    let not_aac = || "The recording's audio isn't AAC".to_string();
    let es = descriptor(esds, 0x03).ok_or_else(not_aac)?;
    let flags = *es.get(2).ok_or_else(not_aac)?;
    let mut at = 3;
    if flags & 0x80 != 0 {
        at += 2;
    }
    if flags & 0x40 != 0 {
        at += 1 + usize::from(*es.get(at).ok_or_else(not_aac)?);
    }
    if flags & 0x20 != 0 {
        at += 2;
    }
    let decoder = descriptor(es.get(at..).ok_or_else(not_aac)?, 0x04).ok_or_else(not_aac)?;
    // MPEG-4 audio (AAC); 0x66-0x68 are MPEG-2 AAC's profiles.
    if !matches!(decoder.first(), Some(0x40 | 0x66..=0x68)) {
        return Err(not_aac());
    }
    let specific = descriptor(decoder.get(13..).ok_or_else(not_aac)?, 0x05)
        .ok_or_else(not_aac)?
        .to_vec();
    let (sample_rate, channels) =
        specific_format(&specific).ok_or("The recording's AAC configuration isn't one I know")?;
    Ok(AacConfig {
        specific,
        sample_rate,
        channels,
    })
}

/// The contents of the first descriptor tagged `tag` in `data` (descriptors one after another).
fn descriptor(data: &[u8], tag: u8) -> Option<&[u8]> {
    let mut at = 0;
    while at < data.len() {
        let this = data[at];
        at += 1;
        let mut len = 0usize;
        for _ in 0..4 {
            let b = *data.get(at)?;
            at += 1;
            len = (len << 7) | usize::from(b & 0x7f);
            if b & 0x80 == 0 {
                break;
            }
        }
        let contents = data.get(at..at + len)?;
        if this == tag {
            return Some(contents);
        }
        at += len;
    }
    None
}

/// The sample rate and channel count an `AudioSpecificConfig` says.
fn specific_format(config: &[u8]) -> Option<(u32, u16)> {
    const RATES: [u32; 13] = [
        96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
    ];
    let mut bits = Bits {
        data: config,
        at: 0,
    };
    if bits.take(5)? == 31 {
        bits.take(6)?;
    }
    let rate = match bits.take(4)? {
        15 => bits.take(24)?,
        index => *RATES.get(index as usize)?,
    };
    let channels = match bits.take(4)? {
        0 => return None,
        7 => 8,
        c @ 1..=6 => c as u16,
        _ => return None,
    };
    Some((rate, channels))
}

struct Bits<'a> {
    data: &'a [u8],
    at: usize,
}

impl Bits<'_> {
    fn take(&mut self, n: usize) -> Option<u32> {
        let mut value = 0;
        for _ in 0..n {
            let byte = self.data.get(self.at / 8)?;
            value = (value << 1) | u32::from((byte >> (7 - self.at % 8)) & 1);
            self.at += 1;
        }
        Some(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(time: i64, duration: u32) -> SourceSample {
        SourceSample {
            offset: 0,
            size: 0,
            time,
            composition: 0,
            duration,
            keyframe: true,
        }
    }

    fn track(handler: &[u8; 4], empty: u64, skip: i64, samples: Vec<SourceSample>) -> SourceTrack {
        SourceTrack {
            handler: *handler,
            title: String::new(),
            timescale: 48_000,
            size: (0, 0),
            entry: Vec::new(),
            media_header: Vec::new(),
            empty,
            skip,
            samples,
        }
    }

    #[test]
    fn starts_a_track_where_its_edit_does() {
        // AAC priming: the first packet is skipped into, so the track starts with the edit.
        let primed = track(b"soun", 0, 1024, vec![sample(0, 1024), sample(1024, 1024)]);
        assert_eq!(start(&primed, 1000), Some(0));
        // Delayed by an empty edit of 370 ms (movie timescale 1000).
        let delayed = track(b"soun", 370, 0, vec![sample(0, 1024)]);
        assert_eq!(start(&delayed, 1000), Some(3_700_000));
        // A cut's video skips the frames before its start: the first shown is the one it lands in.
        let cut = track(
            b"vide",
            0,
            2000,
            vec![sample(0, 1600), sample(1600, 1600), sample(3200, 1600)],
        );
        assert_eq!(start(&cut, 1000), Some(0));
        let empty = track(b"vide", 0, 0, Vec::new());
        assert_eq!(start(&empty, 1000), None);
    }

    #[test]
    fn times_samples_from_the_files_start() {
        let timeline = Timeline {
            timescale: 48_000,
            empty: 3_700_000,
            skip: 1024,
            origin: 1_000_000,
        };
        // The edit's start is 0.37s into the movie, 0.27s after the file's start.
        assert_eq!(timeline.at(1024), 2_700_000);
        assert_eq!(timeline.at(1024 + 48_000), 12_700_000);
        assert_eq!(timeline.at(0), 2_700_000 - 213_333);
    }

    #[test]
    fn rescales_to_the_nearest() {
        assert_eq!(rescale(1, 10_000_000, 48_000), 208);
        assert_eq!(rescale(-1, 10_000_000, 48_000), -208);
        assert_eq!(rescale(3, 1, 2), 2);
        assert_eq!(rescale(-3, 1, 2), -2);
    }

    #[test]
    fn reads_an_avc_configuration() {
        let avcc = [1, 77, 0, 30, 0xff, 0xe1, 0, 3, 0x67, 1, 2, 1, 0, 2, 0x68, 3];
        let mut entry = vec![0u8; 8 + 78];
        entry[4..8].copy_from_slice(b"avc1");
        entry.extend_from_slice(&((8 + avcc.len()) as u32).to_be_bytes());
        entry.extend_from_slice(b"avcC");
        entry.extend_from_slice(&avcc);
        assert_eq!(
            avc_config(&entry).unwrap(),
            AvcConfig {
                length_size: 4,
                parameter_sets: vec![0, 0, 0, 1, 0x67, 1, 2, 0, 0, 0, 1, 0x68, 3],
            }
        );
    }

    #[test]
    fn turns_length_prefixed_nal_units_into_annex_b() {
        let sample = [0, 0, 0, 2, 0x65, 9, 0, 0, 0, 1, 0x06];
        assert_eq!(
            to_annex_b(&sample, 4, &[0, 0, 0, 1, 0x67]),
            vec![0, 0, 0, 1, 0x67, 0, 0, 0, 1, 0x65, 9, 0, 0, 0, 1, 0x06]
        );
    }

    #[test]
    fn reads_the_aac_format() {
        // AAC-LC, 48 kHz, stereo; and mono at 44.1 kHz.
        assert_eq!(specific_format(&[0x11, 0x90]), Some((48_000, 2)));
        assert_eq!(specific_format(&[0x12, 0x08]), Some((44_100, 1)));
    }
}
