//! Writes clips as MP4 files.
//!
//! The header (`moov`) goes before the frames (`mdat`), so a player or the browser can start
//! playing before it has the whole file. Frames keep their own timestamps (variable frame rate),
//! on a 90 kHz clock. There are no B-frames, so each frame is decoded in the order it's shown and
//! no composition offsets are needed.

use std::io::{self, Write};

use crate::video::h264;
use crate::{Packet, Timestamp};

/// The clock frame times are counted in: 90 kHz, as is usual for video, divides every common
/// frame rate's interval well enough.
const VIDEO_TIMESCALE: u32 = 90_000;
/// The movie's own clock, for the overall durations.
const MOVIE_TIMESCALE: u32 = 1000;
/// Frames are grouped into chunks of about this many timescale units (a second), so the header
/// stays small.
const CHUNK: u64 = VIDEO_TIMESCALE as u64;

/// A video track to write: H.264 frames as the encoder made them (Annex B), the first a keyframe.
pub struct VideoTrack<'a> {
    pub size: (u32, u32),
    pub frames: &'a [Packet],
    /// How long the last frame is shown, there being no next frame to say.
    pub last_duration: std::time::Duration,
}

struct Sample {
    data: Vec<u8>,
    duration: u32,
    keyframe: bool,
}

/// Writes `video` as an MP4 file.
pub fn write_mp4(out: &mut impl Write, video: &VideoTrack) -> io::Result<()> {
    let first = video
        .frames
        .first()
        .ok_or_else(|| invalid("a clip needs at least one frame"))?;
    if !first.keyframe {
        return Err(invalid("a clip has to start on a keyframe"));
    }
    let (sps, pps) = h264::parameter_sets(&first.data)
        .ok_or_else(|| invalid("the first keyframe has no SPS and PPS"))?;
    let samples = samples(video);

    let ftyp = mp4_box(
        b"ftyp",
        &[
            b"isom",
            &0x200u32.to_be_bytes()[..],
            b"isom",
            b"iso2",
            b"avc1",
            b"mp41",
        ]
        .concat(),
    );
    // The header's size doesn't depend on where the frames are (offsets are always 64-bit), so
    // build it once to measure, then again with the real offsets.
    let measure = moov(video.size, &sps, &pps, &samples, 0);
    let mdat_data_start = (ftyp.len() + measure.len()) as u64 + 16;
    let moov = moov(video.size, &sps, &pps, &samples, mdat_data_start);
    debug_assert_eq!(moov.len(), measure.len());

    out.write_all(&ftyp)?;
    out.write_all(&moov)?;
    // A 64-bit size, as a clip's frames can pass 4 GB.
    let data_len: u64 = samples.iter().map(|s| s.data.len() as u64).sum();
    out.write_all(&1u32.to_be_bytes())?;
    out.write_all(b"mdat")?;
    out.write_all(&(16 + data_len).to_be_bytes())?;
    for sample in &samples {
        out.write_all(&sample.data)?;
    }
    Ok(())
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

/// A frame's time on the 90 kHz clock, counted from `origin`.
fn to_timescale(pts: Timestamp, origin: Timestamp) -> u64 {
    let ticks = (pts.0 - origin.0).max(0) as u128;
    ((ticks * u128::from(VIDEO_TIMESCALE) + Timestamp::TICKS_PER_SECOND as u128 / 2)
        / Timestamp::TICKS_PER_SECOND as u128) as u64
}

fn samples(video: &VideoTrack) -> Vec<Sample> {
    let origin = video.frames[0].pts;
    // Each frame lasts until the next; times are converted from the origin rather than frame to
    // frame, so rounding doesn't add up over a clip.
    let times: Vec<u64> = video
        .frames
        .iter()
        .map(|f| to_timescale(f.pts, origin))
        .collect();
    let last = (video.last_duration.as_secs_f64() * f64::from(VIDEO_TIMESCALE)).round() as u32;
    video
        .frames
        .iter()
        .enumerate()
        .map(|(i, frame)| Sample {
            data: h264::to_sample(&frame.data),
            duration: times
                .get(i + 1)
                .map_or(last, |next| next.saturating_sub(times[i]) as u32)
                .max(1),
            keyframe: frame.keyframe,
        })
        .collect()
}

fn mp4_box(kind: &[u8; 4], contents: &[u8]) -> Vec<u8> {
    let mut b = Vec::with_capacity(8 + contents.len());
    b.extend_from_slice(&(8 + contents.len() as u32).to_be_bytes());
    b.extend_from_slice(kind);
    b.extend_from_slice(contents);
    b
}

/// A "full box": a box with a version and flags before its contents.
fn full_box(kind: &[u8; 4], version: u8, flags: u32, contents: &[u8]) -> Vec<u8> {
    let mut c = Vec::with_capacity(4 + contents.len());
    c.push(version);
    c.extend_from_slice(&flags.to_be_bytes()[1..]);
    c.extend_from_slice(contents);
    mp4_box(kind, &c)
}

/// Appends big-endian values to a box's contents.
#[derive(Default)]
struct Fields(Vec<u8>);

impl Fields {
    fn u8(mut self, v: u8) -> Self {
        self.0.push(v);
        self
    }
    fn u16(mut self, v: u16) -> Self {
        self.0.extend_from_slice(&v.to_be_bytes());
        self
    }
    fn u32(mut self, v: u32) -> Self {
        self.0.extend_from_slice(&v.to_be_bytes());
        self
    }
    fn u64(mut self, v: u64) -> Self {
        self.0.extend_from_slice(&v.to_be_bytes());
        self
    }
    fn bytes(mut self, v: &[u8]) -> Self {
        self.0.extend_from_slice(v);
        self
    }
    fn zeros(mut self, n: usize) -> Self {
        self.0.resize(self.0.len() + n, 0);
        self
    }
    /// The identity transform, as movie and track headers carry.
    fn matrix(self) -> Self {
        [0x0001_0000, 0, 0, 0, 0x0001_0000, 0, 0, 0, 0x4000_0000]
            .into_iter()
            .fold(self, |f, v| f.u32(v))
    }
}

fn to_movie_time(duration: u64) -> u64 {
    duration * u64::from(MOVIE_TIMESCALE) / u64::from(VIDEO_TIMESCALE)
}

fn moov(size: (u32, u32), sps: &[u8], pps: &[u8], samples: &[Sample], data_start: u64) -> Vec<u8> {
    let duration: u64 = samples.iter().map(|s| u64::from(s.duration)).sum();
    // Version 1 headers: 64-bit durations, so any length of clip fits.
    let mvhd = full_box(
        b"mvhd",
        1,
        0,
        &Fields::default()
            .u64(0) // created
            .u64(0) // modified
            .u32(MOVIE_TIMESCALE)
            .u64(to_movie_time(duration))
            .u32(0x0001_0000) // rate 1.0
            .u16(0x0100) // volume 1.0
            .zeros(10)
            .matrix()
            .zeros(24)
            .u32(2) // next track id
            .0,
    );
    let trak = video_trak(size, sps, pps, samples, data_start, duration);
    mp4_box(b"moov", &[mvhd, trak].concat())
}

fn video_trak(
    size: (u32, u32),
    sps: &[u8],
    pps: &[u8],
    samples: &[Sample],
    data_start: u64,
    duration: u64,
) -> Vec<u8> {
    let tkhd = full_box(
        b"tkhd",
        1,
        0x3, // enabled, in the movie
        &Fields::default()
            .u64(0)
            .u64(0)
            .u32(1) // track id
            .u32(0)
            .u64(to_movie_time(duration))
            .zeros(8)
            .u16(0) // layer
            .u16(0) // alternate group
            .u16(0) // volume: none for video
            .u16(0)
            .matrix()
            .u32(size.0 << 16)
            .u32(size.1 << 16)
            .0,
    );
    let mdhd = full_box(
        b"mdhd",
        1,
        0,
        &Fields::default()
            .u64(0)
            .u64(0)
            .u32(VIDEO_TIMESCALE)
            .u64(duration)
            .u16(0x55c4) // language: "und"
            .u16(0)
            .0,
    );
    let hdlr = full_box(
        b"hdlr",
        0,
        0,
        &Fields::default()
            .u32(0)
            .bytes(b"vide")
            .zeros(12)
            .bytes(b"Video\0")
            .0,
    );
    let vmhd = full_box(b"vmhd", 0, 1, &[0; 8]);
    let dref = full_box(
        b"dref",
        0,
        0,
        &[&1u32.to_be_bytes()[..], &full_box(b"url ", 0, 1, &[])].concat(),
    );
    let dinf = mp4_box(b"dinf", &dref);
    let stbl = mp4_box(
        b"stbl",
        &[
            stsd(size, sps, pps),
            stts(samples),
            stss(samples),
            chunks(samples, data_start),
        ]
        .concat(),
    );
    let minf = mp4_box(b"minf", &[vmhd, dinf, stbl].concat());
    let mdia = mp4_box(b"mdia", &[mdhd, hdlr, minf].concat());
    mp4_box(b"trak", &[tkhd, mdia].concat())
}

fn stsd(size: (u32, u32), sps: &[u8], pps: &[u8]) -> Vec<u8> {
    let avcc = mp4_box(
        b"avcC",
        &Fields::default()
            .u8(1) // version
            .u8(sps.get(1).copied().unwrap_or(0)) // profile
            .u8(sps.get(2).copied().unwrap_or(0)) // profile compatibility
            .u8(sps.get(3).copied().unwrap_or(0)) // level
            .u8(0xff) // four-byte lengths
            .u8(0xe1) // one SPS
            .u16(sps.len() as u16)
            .bytes(sps)
            .u8(1) // one PPS
            .u16(pps.len() as u16)
            .bytes(pps)
            // High profile's extra fields: 4:2:0, 8-bit, as NV12 is.
            .bytes(&[0xfd, 0xf8, 0xf8, 0])
            .0,
    );
    // BT.709 primaries, transfer and matrix, studio range: what the converter writes.
    let colr = mp4_box(
        b"colr",
        &Fields::default()
            .bytes(b"nclx")
            .u16(1)
            .u16(1)
            .u16(1)
            .u8(0)
            .0,
    );
    let avc1 = mp4_box(
        b"avc1",
        &Fields::default()
            .zeros(6)
            .u16(1) // data reference index
            .zeros(16)
            .u16(size.0 as u16)
            .u16(size.1 as u16)
            .u32(0x0048_0000) // 72 dpi
            .u32(0x0048_0000)
            .u32(0)
            .u16(1) // one frame per sample
            .zeros(32) // compressor name
            .u16(0x18) // depth
            .u16(0xffff)
            .bytes(&avcc)
            .bytes(&colr)
            .0,
    );
    full_box(b"stsd", 0, 0, &[&1u32.to_be_bytes()[..], &avc1].concat())
}

/// Sample durations, run-length encoded.
fn stts(samples: &[Sample]) -> Vec<u8> {
    let mut runs: Vec<(u32, u32)> = Vec::new();
    for s in samples {
        match runs.last_mut() {
            Some((count, duration)) if *duration == s.duration => *count += 1,
            _ => runs.push((1, s.duration)),
        }
    }
    let fields = runs.iter().fold(
        Fields::default().u32(runs.len() as u32),
        |f, &(count, duration)| f.u32(count).u32(duration),
    );
    full_box(b"stts", 0, 0, &fields.0)
}

/// Which samples are keyframes (numbered from 1).
fn stss(samples: &[Sample]) -> Vec<u8> {
    let keyframes: Vec<u32> = (1..)
        .zip(samples)
        .filter(|(_, s)| s.keyframe)
        .map(|(n, _)| n)
        .collect();
    let fields = keyframes
        .iter()
        .fold(Fields::default().u32(keyframes.len() as u32), |f, &n| {
            f.u32(n)
        });
    full_box(b"stss", 0, 0, &fields.0)
}

/// Sample sizes, and how samples group into chunks and where each chunk starts.
fn chunks(samples: &[Sample], data_start: u64) -> Vec<u8> {
    // Samples per chunk, a chunk ending once it spans `CHUNK`.
    let mut per_chunk: Vec<u32> = Vec::new();
    let mut offsets: Vec<u64> = Vec::new();
    let (mut offset, mut span) = (data_start, u64::MAX);
    for s in samples {
        if span >= CHUNK {
            per_chunk.push(0);
            offsets.push(offset);
            span = 0;
        }
        *per_chunk.last_mut().expect("a chunk was started") += 1;
        span += u64::from(s.duration);
        offset += s.data.len() as u64;
    }
    // Sample-to-chunk is run-length encoded too: (first chunk, samples per chunk, description).
    let mut runs: Vec<(u32, u32)> = Vec::new();
    for (chunk, &count) in (1..).zip(&per_chunk) {
        if runs.last().is_none_or(|&(_, c)| c != count) {
            runs.push((chunk, count));
        }
    }
    let stsc = full_box(
        b"stsc",
        0,
        0,
        &runs
            .iter()
            .fold(
                Fields::default().u32(runs.len() as u32),
                |f, &(first, count)| f.u32(first).u32(count).u32(1),
            )
            .0,
    );
    let stsz = full_box(
        b"stsz",
        0,
        0,
        &samples
            .iter()
            .fold(
                Fields::default().u32(0).u32(samples.len() as u32),
                |f, s| f.u32(s.data.len() as u32),
            )
            .0,
    );
    let co64 = full_box(
        b"co64",
        0,
        0,
        &offsets
            .iter()
            .fold(Fields::default().u32(offsets.len() as u32), |f, &o| {
                f.u64(o)
            })
            .0,
    );
    [stsc, stsz, co64].concat()
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::time::Duration;

    use super::*;

    const MS: i64 = Timestamp::TICKS_PER_SECOND / 1000;

    fn frame(ms: i64, keyframe: bool, slice: &[u8]) -> Packet {
        let mut data = vec![0, 0, 0, 1, 0x09, 0xf0];
        if keyframe {
            data.extend_from_slice(&[0, 0, 0, 1, 0x67, 0x64, 0x00, 0x28, 0, 0, 0, 1, 0x68, 0xee]);
        }
        data.extend_from_slice(&[0, 0, 0, 1]);
        data.extend_from_slice(slice);
        Packet {
            pts: Timestamp(1_000_000 + ms * MS),
            keyframe,
            data: Arc::from(data),
        }
    }

    fn clip() -> Vec<Packet> {
        // Two seconds at an uneven ~60 fps, a keyframe every second.
        (0..120)
            .map(|i| {
                let ms = i * 1000 / 60 + if i % 3 == 1 { 2 } else { 0 };
                let keyframe = i % 60 == 0;
                frame(
                    ms,
                    keyframe,
                    if keyframe {
                        &[0x65, 1, 2, 3]
                    } else {
                        &[0x41, 4, 5]
                    },
                )
            })
            .collect()
    }

    /// Finds the first box of `kind` in `data`, descending into the boxes on `path` first.
    fn find<'a>(mut data: &'a [u8], path: &[&[u8; 4]]) -> Option<&'a [u8]> {
        for kind in path {
            let mut at = 0;
            loop {
                let size = u32::from_be_bytes(data.get(at..at + 4)?.try_into().ok()?) as usize;
                let (header, size) = if size == 1 {
                    (
                        16,
                        u64::from_be_bytes(data.get(at + 8..at + 16)?.try_into().ok()?) as usize,
                    )
                } else {
                    (8, size)
                };
                if &data[at + 4..at + 8] == *kind {
                    data = &data[at + header..at + size];
                    break;
                }
                at += size;
            }
        }
        Some(data)
    }

    fn write(frames: &[Packet]) -> Vec<u8> {
        let mut out = Vec::new();
        write_mp4(
            &mut out,
            &VideoTrack {
                size: (1920, 1080),
                frames,
                last_duration: Duration::from_millis(16),
            },
        )
        .unwrap();
        out
    }

    #[test]
    fn puts_the_header_first_and_the_frames_where_it_says() {
        let frames = clip();
        let file = write(&frames);
        let moov_at = file.windows(4).position(|w| w == b"moov").unwrap();
        let mdat_at = file.windows(4).position(|w| w == b"mdat").unwrap();
        assert!(moov_at < mdat_at);

        let stbl = find(&file, &[b"moov", b"trak", b"mdia", b"minf", b"stbl"]).unwrap();
        let co64 = find(stbl, &[b"co64"]).unwrap();
        let first_chunk = u64::from_be_bytes(co64[8..16].try_into().unwrap()) as usize;
        // The first sample is the keyframe's slice, length-prefixed, parameter sets left out.
        assert_eq!(
            &file[first_chunk..first_chunk + 8],
            &[0, 0, 0, 4, 0x65, 1, 2, 3]
        );
        // Two chunks of a second each.
        assert_eq!(u32::from_be_bytes(co64[4..8].try_into().unwrap()), 2);
        let second_chunk = u64::from_be_bytes(co64[16..24].try_into().unwrap()) as usize;
        assert_eq!(
            &file[second_chunk..second_chunk + 8],
            &[0, 0, 0, 4, 0x65, 1, 2, 3]
        );
    }

    #[test]
    fn keeps_each_frames_time() {
        let file = write(&clip());
        let stbl = find(&file, &[b"moov", b"trak", b"mdia", b"minf", b"stbl"]).unwrap();
        let stts = find(stbl, &[b"stts"]).unwrap();
        let runs = u32::from_be_bytes(stts[4..8].try_into().unwrap()) as usize;
        let mut time = 0u64;
        let mut times = vec![0u64];
        for r in 0..runs {
            let at = 8 + r * 8;
            let count = u32::from_be_bytes(stts[at..at + 4].try_into().unwrap());
            let duration = u32::from_be_bytes(stts[at + 4..at + 8].try_into().unwrap());
            for _ in 0..count {
                time += u64::from(duration);
                times.push(time);
            }
        }
        for (i, frame) in clip().iter().enumerate() {
            let expected = (frame.pts.0 - 1_000_000) as u64 * 9 / 1000;
            assert_eq!(times[i], expected, "frame {i}");
        }
        // The last frame lasts what it was given.
        assert_eq!(times[120] - times[119], 16 * 90);

        let stss = find(stbl, &[b"stss"]).unwrap();
        assert_eq!(&stss[4..16], &[0, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0, 61]);
    }

    #[test]
    fn says_how_long_the_clip_is() {
        let dir = std::env::temp_dir().join(format!("clipper-mux-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("clip.mp4");
        std::fs::write(&path, write(&clip())).unwrap();
        let seconds = clipper_uploader::mp4::duration_sec(&path).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        // The last frame starts at 1.983s and lasts 16ms.
        assert!((seconds - 1.999).abs() < 0.002, "{seconds}");
    }

    #[test]
    fn refuses_a_clip_that_cant_be_decoded() {
        let mut out = Vec::new();
        let frames = clip();
        let track = |frames| VideoTrack {
            size: (2, 2),
            frames,
            last_duration: Duration::ZERO,
        };
        assert!(write_mp4(&mut out, &track(&[])).is_err());
        assert!(write_mp4(&mut out, &track(&frames[1..])).is_err());
    }
}
