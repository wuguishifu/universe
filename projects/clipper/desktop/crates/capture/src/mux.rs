//! Writes clips as MP4 files: one H.264 video track and an AAC track per audio source.
//!
//! The header (`moov`) goes before the media (`mdat`), so a player or the browser can start
//! playing before it has the whole file, and the tracks' media is interleaved about a second at a
//! time, so playing from the start doesn't need to read from all over the file.
//!
//! The clip starts at the video's first frame (a keyframe). Frames keep their own timestamps
//! (variable frame rate), on a 90 kHz clock. There are no B-frames, so each frame is decoded in
//! the order it's shown and no composition offsets are needed. Audio packets don't start exactly
//! where the video does, so each audio track's edit list says where in it the clip starts.

use std::io::{self, Write};

use crate::audio::SAMPLE_RATE;
use crate::audio_encode::SAMPLES_PER_PACKET;
use crate::video::h264;
use crate::{Packet, Timestamp};

/// The clock frame times are counted in: 90 kHz, as is usual for video, divides every common
/// frame rate's interval well enough.
const VIDEO_TIMESCALE: u32 = 90_000;
/// The movie's own clock, for the overall durations.
const MOVIE_TIMESCALE: u32 = 1000;

/// A video track to write: H.264 frames as the encoder made them (Annex B), the first a keyframe.
pub struct VideoTrack<'a> {
    pub size: (u32, u32),
    pub frames: &'a [Packet],
    /// How long the last frame is shown, there being no next frame to say.
    pub last_duration: std::time::Duration,
}

/// An audio track to write: continuous AAC packets of [`SAMPLES_PER_PACKET`] samples at
/// [`SAMPLE_RATE`]. Packets that end before the video starts are left out.
pub struct AudioTrack<'a> {
    pub title: &'a str,
    /// The encoder's `AudioSpecificConfig`.
    pub config: &'a [u8],
    pub packets: &'a [Packet],
}

pub(crate) struct Sample {
    /// As it's stored in the file: length-prefixed NAL units for video.
    pub data: Vec<u8>,
    pub duration: u32,
    pub keyframe: bool,
}

pub(crate) enum Kind {
    Video {
        size: (u32, u32),
        sps: Vec<u8>,
        pps: Vec<u8>,
    },
    Audio {
        title: String,
        config: Vec<u8>,
        channels: u16,
        sample_rate: u32,
        /// Bits a second, for the header.
        bitrate: u32,
    },
    /// A track copied from another MP4 (see crate::cut): its sample description and media
    /// header as they were.
    Copied {
        /// `vide` or `soun`.
        handler: [u8; 4],
        title: String,
        /// The `stsd` entry (`avc1`, `mp4a`…), whole.
        entry: Vec<u8>,
        /// The `vmhd` or `smhd`, whole.
        media_header: Vec<u8>,
        size: (u32, u32),
    },
}

impl Kind {
    fn is_video(&self) -> bool {
        match self {
            Self::Video { .. } => true,
            Self::Audio { .. } => false,
            Self::Copied { handler, .. } => handler == b"vide",
        }
    }
}

pub(crate) struct Track {
    pub kind: Kind,
    pub timescale: u32,
    pub samples: Vec<Sample>,
    /// Where the first sample is relative to the clip's start, in the track's timescale: before
    /// it (negative) or after it.
    pub start: i64,
    /// How long the track plays in the clip, in the track's timescale, when that's shorter than
    /// its samples (a cut that ends partway through its last frame). `None`: to the last
    /// sample's end.
    pub length: Option<u64>,
}

impl Track {
    fn media_duration(&self) -> u64 {
        self.samples.iter().map(|s| u64::from(s.duration)).sum()
    }

    /// How long the track plays in the clip, in the track's timescale: from the clip's start
    /// to its last sample's end, or `length`.
    fn duration(&self) -> u64 {
        self.length
            .unwrap_or((self.media_duration() as i64 + self.start).max(0) as u64)
    }

    fn to_movie_time(&self, duration: u64) -> u64 {
        duration * u64::from(MOVIE_TIMESCALE) / u64::from(self.timescale)
    }
}

/// A run of one track's samples stored together.
struct Chunk {
    track: usize,
    /// The track's samples `first..first + count`.
    first: usize,
    count: usize,
    /// When it starts, in [`Timestamp`] ticks from the clip's start, to put chunks in order.
    time: i64,
    offset: u64,
}

/// Writes `video` and `audio` as an MP4 file.
pub fn write_mp4(out: &mut impl Write, video: &VideoTrack, audio: &[AudioTrack]) -> io::Result<()> {
    let video = &VideoTrack {
        frames: since_parameter_change(video.frames),
        ..*video
    };
    let first = video
        .frames
        .first()
        .ok_or_else(|| invalid("a clip needs at least one frame"))?;
    if !first.keyframe {
        return Err(invalid("a clip has to start on a keyframe"));
    }
    let (sps, pps) = h264::parameter_sets(&first.data)
        .ok_or_else(|| invalid("the first keyframe has no SPS and PPS"))?;
    let origin = first.pts;
    let mut tracks = vec![Track {
        kind: Kind::Video {
            size: video.size,
            sps,
            pps,
        },
        timescale: VIDEO_TIMESCALE,
        samples: video_samples(video),
        start: 0,
        length: None,
    }];
    tracks.extend(audio.iter().map(|a| audio_track(a, origin)));
    write_tracks(out, &tracks)
}

/// Writes `tracks` as an MP4 file, the header first, the first track video.
pub(crate) fn write_tracks(out: &mut impl Write, tracks: &[Track]) -> io::Result<()> {
    let mut chunks = chunks(tracks);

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
    // The header's size doesn't depend on where the media is (offsets are always 64-bit), so
    // build it once to measure, then again with the real offsets.
    let measure = moov(tracks, &chunks);
    let mut offset = (ftyp.len() + measure.len()) as u64 + 16;
    for chunk in &mut chunks {
        chunk.offset = offset;
        offset += tracks[chunk.track].samples[chunk.first..chunk.first + chunk.count]
            .iter()
            .map(|s| s.data.len() as u64)
            .sum::<u64>();
    }
    let moov = moov(tracks, &chunks);
    debug_assert_eq!(moov.len(), measure.len());

    out.write_all(&ftyp)?;
    out.write_all(&moov)?;
    // A 64-bit size, as a clip's media can pass 4 GB.
    let data_len = offset - (ftyp.len() + moov.len()) as u64 - 16;
    out.write_all(&1u32.to_be_bytes())?;
    out.write_all(b"mdat")?;
    out.write_all(&(16 + data_len).to_be_bytes())?;
    for chunk in &chunks {
        for sample in &tracks[chunk.track].samples[chunk.first..chunk.first + chunk.count] {
            out.write_all(&sample.data)?;
        }
    }
    Ok(())
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

/// `ticks` (of [`Timestamp`]) on a `timescale` clock, rounded.
fn to_timescale(ticks: i64, timescale: u32) -> i64 {
    let scaled = i128::from(ticks) * i128::from(timescale);
    let tps = i128::from(Timestamp::TICKS_PER_SECOND);
    (if scaled >= 0 {
        (scaled + tps / 2) / tps
    } else {
        (scaled - tps / 2) / tps
    }) as i64
}

/// The frames from where the encoder's parameter sets last changed. A track keeps one set, in
/// its header, and the frames before a change can't be decoded with the new one. They only change
/// when the video was started again on a new encoder (after the GPU was reset), so the clip
/// starts there.
pub fn since_parameter_change(frames: &[Packet]) -> &[Packet] {
    let mut start = 0;
    let mut current = None;
    for (i, frame) in frames.iter().enumerate().filter(|(_, f)| f.keyframe) {
        // The parameter sets come first, so there's no need to look through the whole picture.
        let head = &frame.data[..frame.data.len().min(1024)];
        let Some(sets) = h264::parameter_sets(head) else {
            continue;
        };
        if current.as_ref().is_some_and(|c| *c != sets) {
            start = i;
        }
        current = Some(sets);
    }
    &frames[start..]
}

fn video_samples(video: &VideoTrack) -> Vec<Sample> {
    let origin = video.frames[0].pts;
    // Each frame lasts until the next; times are converted from the origin rather than frame to
    // frame, so rounding doesn't add up over a clip.
    let times: Vec<i64> = video
        .frames
        .iter()
        .map(|f| to_timescale((f.pts.0 - origin.0).max(0), VIDEO_TIMESCALE))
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
                .map_or(last, |next| (next - times[i]).max(0) as u32)
                .max(1),
            keyframe: frame.keyframe,
        })
        .collect()
}

fn audio_track(audio: &AudioTrack, origin: Timestamp) -> Track {
    let length =
        Timestamp::TICKS_PER_SECOND * i64::from(SAMPLES_PER_PACKET) / i64::from(SAMPLE_RATE);
    let packets: Vec<&Packet> = audio
        .packets
        .iter()
        .skip_while(|p| p.pts.0 + length <= origin.0)
        .collect();
    let start = packets
        .first()
        .map_or(0, |p| to_timescale(p.pts.0 - origin.0, SAMPLE_RATE));
    Track {
        kind: Kind::Audio {
            title: audio.title.to_owned(),
            config: audio.config.to_vec(),
            channels: crate::audio::CHANNELS,
            sample_rate: SAMPLE_RATE,
            bitrate: crate::audio_encode::BITRATE,
        },
        timescale: SAMPLE_RATE,
        samples: packets
            .iter()
            .map(|p| Sample {
                data: p.data.to_vec(),
                duration: SAMPLES_PER_PACKET,
                keyframe: true,
            })
            .collect(),
        start,
        length: None,
    }
}

/// Every track's samples in chunks of about a second, in the order they're played.
fn chunks(tracks: &[Track]) -> Vec<Chunk> {
    let mut chunks = Vec::new();
    for (t, track) in tracks.iter().enumerate() {
        let to_ticks = |time: i64| {
            (i128::from(time) * i128::from(Timestamp::TICKS_PER_SECOND)
                / i128::from(track.timescale)) as i64
        };
        let mut time = track.start;
        let mut chunk: Option<Chunk> = None;
        for (i, sample) in track.samples.iter().enumerate() {
            let full = chunk
                .as_ref()
                .is_some_and(|c| to_ticks(time) - c.time >= Timestamp::TICKS_PER_SECOND);
            if full {
                chunks.extend(chunk.take());
            }
            chunk
                .get_or_insert(Chunk {
                    track: t,
                    first: i,
                    count: 0,
                    time: to_ticks(time),
                    offset: 0,
                })
                .count += 1;
            time += i64::from(sample.duration);
        }
        chunks.extend(chunk);
    }
    // Stable: at the same time, video goes first.
    chunks.sort_by_key(|c| c.time);
    chunks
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

fn moov(tracks: &[Track], chunks: &[Chunk]) -> Vec<u8> {
    let duration = tracks
        .iter()
        .map(|t| t.to_movie_time(t.duration()))
        .max()
        .unwrap_or(0);
    // Version 1 headers: 64-bit durations, so any length of clip fits.
    let mvhd = full_box(
        b"mvhd",
        1,
        0,
        &Fields::default()
            .u64(0) // created
            .u64(0) // modified
            .u32(MOVIE_TIMESCALE)
            .u64(duration)
            .u32(0x0001_0000) // rate 1.0
            .u16(0x0100) // volume 1.0
            .zeros(10)
            .matrix()
            .zeros(24)
            .u32(tracks.len() as u32 + 1) // next track id
            .0,
    );
    let mut contents = mvhd;
    for (t, track) in tracks.iter().enumerate() {
        let own: Vec<&Chunk> = chunks.iter().filter(|c| c.track == t).collect();
        // The first audio track is the one played; the others are alternatives to it.
        let enabled = t <= 1;
        contents.extend(trak(track, t as u32 + 1, enabled, &own));
    }
    mp4_box(b"moov", &contents)
}

fn trak(track: &Track, id: u32, enabled: bool, chunks: &[&Chunk]) -> Vec<u8> {
    let (width, height, volume, group) = match &track.kind {
        Kind::Video { size, .. } => (size.0, size.1, 0, 0),
        Kind::Copied { size, .. } if track.kind.is_video() => (size.0, size.1, 0, 0),
        // Audio tracks are alternatives to each other: one plays at a time.
        Kind::Audio { .. } | Kind::Copied { .. } => (0, 0, 0x0100, 1),
    };
    let tkhd = full_box(
        b"tkhd",
        1,
        // In the movie, and enabled (played) or not.
        if enabled { 0x3 } else { 0x2 },
        &Fields::default()
            .u64(0)
            .u64(0)
            .u32(id)
            .u32(0)
            .u64(track.to_movie_time(track.duration()))
            .zeros(8)
            .u16(0) // layer
            .u16(group)
            .u16(volume)
            .u16(0)
            .matrix()
            .u32(width << 16)
            .u32(height << 16)
            .0,
    );
    let mdhd = full_box(
        b"mdhd",
        1,
        0,
        &Fields::default()
            .u64(0)
            .u64(0)
            .u32(track.timescale)
            .u64(track.media_duration())
            .u16(0x55c4) // language: "und"
            .u16(0)
            .0,
    );
    let (handler, name, media_header): (&[u8; 4], &str, Vec<u8>) = match &track.kind {
        Kind::Video { .. } => (b"vide", "Video", full_box(b"vmhd", 0, 1, &[0; 8])),
        Kind::Audio { title, .. } => (b"soun", title, full_box(b"smhd", 0, 0, &[0; 4])),
        Kind::Copied {
            handler,
            title,
            media_header,
            ..
        } => (handler, title, media_header.clone()),
    };
    let hdlr = full_box(
        b"hdlr",
        0,
        0,
        &Fields::default()
            .u32(0)
            .bytes(handler)
            .zeros(12)
            .bytes(name.as_bytes())
            .u8(0)
            .0,
    );
    let dref = full_box(
        b"dref",
        0,
        0,
        &[&1u32.to_be_bytes()[..], &full_box(b"url ", 0, 1, &[])].concat(),
    );
    let dinf = mp4_box(b"dinf", &dref);
    let mut stbl = vec![stsd(&track.kind), stts(&track.samples)];
    if track.kind.is_video() {
        stbl.push(stss(&track.samples));
    }
    stbl.push(sample_locations(&track.samples, chunks));
    let stbl = mp4_box(b"stbl", &stbl.concat());
    let minf = mp4_box(b"minf", &[media_header, dinf, stbl].concat());
    let mdia = mp4_box(b"mdia", &[mdhd, hdlr, minf].concat());

    let mut contents = tkhd;
    contents.extend(edts(track));
    contents.extend(mdia);
    match &track.kind {
        Kind::Audio { title, .. } | Kind::Copied { title, .. } if !track.kind.is_video() => {
            // The track's title, as players and ffmpeg read it.
            contents.extend(mp4_box(b"udta", &mp4_box(b"name", title.as_bytes())));
        }
        _ => {}
    }
    mp4_box(b"trak", &contents)
}

/// The edit list, for a track that doesn't start with the clip or plays for less than all its
/// samples: where in it the clip starts, or how long the clip plays before it does, and how long it
/// plays for.
fn edts(track: &Track) -> Vec<u8> {
    if track.start == 0 && track.length.is_none() {
        return Vec::new();
    }
    let duration = track.duration() as i64;
    // (duration in the movie's timescale, where in the track's media it starts; -1 for none)
    let edits: Vec<(u64, i64)> = if track.start <= 0 {
        let skip = -track.start;
        vec![(track.to_movie_time(duration.max(0) as u64), skip)]
    } else {
        vec![
            (track.to_movie_time(track.start as u64), -1),
            (
                track.to_movie_time((duration - track.start).max(0) as u64),
                0,
            ),
        ]
    };
    let elst = full_box(
        b"elst",
        1,
        0,
        &edits
            .iter()
            .fold(
                Fields::default().u32(edits.len() as u32),
                |f, &(duration, media_time)| {
                    f.u64(duration)
                        .u64(media_time as u64)
                        .u16(1) // rate 1.0
                        .u16(0)
                },
            )
            .0,
    );
    mp4_box(b"edts", &elst)
}

fn stsd(kind: &Kind) -> Vec<u8> {
    let entry = match kind {
        Kind::Video { size, sps, pps } => avc1(*size, sps, pps),
        Kind::Audio {
            config,
            channels,
            sample_rate,
            bitrate,
            ..
        } => mp4a(config, *channels, *sample_rate, *bitrate),
        Kind::Copied { entry, .. } => entry.clone(),
    };
    full_box(b"stsd", 0, 0, &[&1u32.to_be_bytes()[..], &entry].concat())
}

fn avc1(size: (u32, u32), sps: &[u8], pps: &[u8]) -> Vec<u8> {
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
    mp4_box(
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
    )
}

/// An MPEG-4 descriptor: a tag, its length, then its contents.
fn descriptor(tag: u8, contents: &[u8]) -> Vec<u8> {
    // The length in 7-bit groups, as many as it needs, high groups flagged as continuing.
    let mut length = Vec::new();
    let mut n = contents.len();
    loop {
        length.push((n & 0x7f) as u8);
        n >>= 7;
        if n == 0 {
            break;
        }
    }
    length.reverse();
    let last = length.len() - 1;
    for byte in &mut length[..last] {
        *byte |= 0x80;
    }
    [&[tag][..], &length, contents].concat()
}

fn mp4a(config: &[u8], channels: u16, sample_rate: u32, bitrate: u32) -> Vec<u8> {
    let decoder_config = descriptor(
        0x04,
        &Fields::default()
            .u8(0x40) // MPEG-4 audio
            .u8(0x15) // an audio stream
            .bytes(&[0, 0x18, 0]) // buffer size: 6 KB
            .u32(bitrate) // max
            .u32(bitrate) // average
            .bytes(&descriptor(0x05, config))
            .0,
    );
    let es = descriptor(
        0x03,
        &Fields::default()
            .u16(0) // ES id
            .u8(0) // flags
            .bytes(&decoder_config)
            .bytes(&descriptor(0x06, &[0x02])) // the MP4 sync layer
            .0,
    );
    mp4_box(
        b"mp4a",
        &Fields::default()
            .zeros(6)
            .u16(1) // data reference index
            .zeros(8)
            .u16(channels)
            .u16(16) // sample size
            .u16(0)
            .u16(0)
            .u32(sample_rate << 16)
            .bytes(&full_box(b"esds", 0, 0, &es))
            .0,
    )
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

/// Sample sizes, and how a track's samples group into chunks and where each chunk is.
fn sample_locations(samples: &[Sample], chunks: &[&Chunk]) -> Vec<u8> {
    // Sample-to-chunk is run-length encoded: (first chunk, samples per chunk, description).
    let mut runs: Vec<(u32, u32)> = Vec::new();
    for (n, chunk) in (1..).zip(chunks) {
        if runs.last().is_none_or(|&(_, c)| c as usize != chunk.count) {
            runs.push((n, chunk.count as u32));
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
        &chunks
            .iter()
            .fold(Fields::default().u32(chunks.len() as u32), |f, c| {
                f.u64(c.offset)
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
    const START: i64 = 1_000_000;

    fn frame(ms: i64, keyframe: bool, slice: &[u8]) -> Packet {
        let mut data = vec![0, 0, 0, 1, 0x09, 0xf0];
        if keyframe {
            data.extend_from_slice(&[0, 0, 0, 1, 0x67, 0x64, 0x00, 0x28, 0, 0, 0, 1, 0x68, 0xee]);
        }
        data.extend_from_slice(&[0, 0, 0, 1]);
        data.extend_from_slice(slice);
        Packet {
            pts: Timestamp(START + ms * MS),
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

    /// Two and a half seconds of audio packets, the first `from_ms` from the video's start, each
    /// holding its number.
    fn audio(from_ms: i64) -> Vec<Packet> {
        let length = Timestamp::TICKS_PER_SECOND * 1024 / 48_000;
        (0..118)
            .map(|n| Packet {
                pts: Timestamp(START + from_ms * MS + n * length),
                keyframe: true,
                data: Arc::from(vec![0xaa, n as u8]),
            })
            .collect()
    }

    /// The contents of each box of `kind` in `data`.
    fn boxes<'a>(data: &'a [u8], kind: &[u8; 4]) -> Vec<&'a [u8]> {
        let mut found = Vec::new();
        let mut at = 0;
        while at + 8 <= data.len() {
            let size = u32::from_be_bytes(data[at..at + 4].try_into().unwrap()) as usize;
            let (header, size) = if size == 1 {
                (
                    16,
                    u64::from_be_bytes(data[at + 8..at + 16].try_into().unwrap()) as usize,
                )
            } else {
                (8, size)
            };
            if &data[at + 4..at + 8] == kind {
                found.push(&data[at + header..at + size]);
            }
            at += size;
        }
        found
    }

    /// The first box of `kind` in `data`, descending into the boxes on `path` first.
    fn find<'a>(data: &'a [u8], path: &[&[u8; 4]]) -> Option<&'a [u8]> {
        path.iter()
            .try_fold(data, |data, kind| boxes(data, kind).first().copied())
    }

    fn u32_at(data: &[u8], at: usize) -> u32 {
        u32::from_be_bytes(data[at..at + 4].try_into().unwrap())
    }

    fn u64_at(data: &[u8], at: usize) -> u64 {
        u64::from_be_bytes(data[at..at + 8].try_into().unwrap())
    }

    fn write(frames: &[Packet], audio: &[AudioTrack]) -> Vec<u8> {
        let mut out = Vec::new();
        write_mp4(
            &mut out,
            &VideoTrack {
                size: (1920, 1080),
                frames,
                last_duration: Duration::from_millis(16),
            },
            audio,
        )
        .unwrap();
        out
    }

    fn tracks(file: &[u8]) -> Vec<&[u8]> {
        boxes(find(file, &[b"moov"]).unwrap(), b"trak")
    }

    fn stbl(trak: &[u8]) -> &[u8] {
        find(trak, &[b"mdia", b"minf", b"stbl"]).unwrap()
    }

    #[test]
    fn puts_the_header_first_and_the_frames_where_it_says() {
        let file = write(&clip(), &[]);
        let moov_at = file.windows(4).position(|w| w == b"moov").unwrap();
        let mdat_at = file.windows(4).position(|w| w == b"mdat").unwrap();
        assert!(moov_at < mdat_at);

        let co64 = find(stbl(tracks(&file)[0]), &[b"co64"]).unwrap();
        // Two chunks of a second each.
        assert_eq!(u32_at(co64, 4), 2);
        for chunk in [0, 1] {
            let at = u64_at(co64, 8 + chunk * 8) as usize;
            // Each starts with a keyframe's slice, length-prefixed, parameter sets left out.
            assert_eq!(&file[at..at + 8], &[0, 0, 0, 4, 0x65, 1, 2, 3]);
        }
    }

    #[test]
    fn keeps_each_frames_time() {
        let frames = clip();
        let file = write(&frames, &[]);
        let stbl = stbl(tracks(&file)[0]);
        let stts = find(stbl, &[b"stts"]).unwrap();
        let mut times = vec![0u64];
        for r in 0..u32_at(stts, 4) as usize {
            let (count, duration) = (u32_at(stts, 8 + r * 8), u32_at(stts, 12 + r * 8));
            for _ in 0..count {
                times.push(times.last().unwrap() + u64::from(duration));
            }
        }
        for (i, frame) in frames.iter().enumerate() {
            let expected = (frame.pts.0 - START) as u64 * 9 / 1000;
            assert_eq!(times[i], expected, "frame {i}");
        }
        // The last frame lasts what it was given.
        assert_eq!(times[120] - times[119], 16 * 90);

        let stss = find(stbl, &[b"stss"]).unwrap();
        assert_eq!(&stss[4..16], &[0, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0, 61]);
    }

    #[test]
    fn starts_where_the_encoder_changed() {
        // Restarted on a new encoder a second in (the GPU was reset), with another SPS.
        let mut frames = clip();
        let mut data = frames[60].data.to_vec();
        data[13] = 0x29; // level 4.1, not 4.0
        frames[60].data = Arc::from(data);
        assert_eq!(since_parameter_change(&frames).len(), 60);
        let file = write(&frames, &[]);
        let stsz = find(stbl(tracks(&file)[0]), &[b"stsz"]).unwrap();
        assert_eq!(u32_at(stsz, 8), 60);
        // The header has the new SPS.
        let avcc = file.windows(4).position(|w| w == b"avcC").unwrap();
        assert_eq!(file[avcc + 4 + 3], 0x29);

        // The same parameter sets throughout: the whole clip.
        assert_eq!(since_parameter_change(&clip()).len(), 120);
    }

    #[test]
    fn says_how_long_the_clip_is() {
        let dir = std::env::temp_dir().join(format!("clipper-mux-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("clip.mp4");
        std::fs::write(&path, write(&clip(), &[])).unwrap();
        let seconds = clipper_uploader::mp4::duration_sec(&path).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        // The last frame starts at 1.983s and lasts 16ms.
        assert!((seconds - 1.999).abs() < 0.002, "{seconds}");
    }

    #[test]
    fn starts_audio_where_the_video_starts() {
        // Packets every ~21.3ms from 100ms before the video: the 5th starts 14.7ms before it.
        let early = audio(-100);
        let file = write(
            &clip(),
            &[AudioTrack {
                title: "Desktop",
                config: &[0x11, 0x90],
                packets: &early,
            }],
        );
        let trak = tracks(&file)[1];
        // Packets that end before the video starts are left out.
        let co64 = find(stbl(trak), &[b"co64"]).unwrap();
        let first = u64_at(co64, 8) as usize;
        assert_eq!(&file[first..first + 2], &[0xaa, 4]);
        // The edit list skips the 14.7ms of it before the video, in 48 kHz samples.
        let elst = find(trak, &[b"edts", b"elst"]).unwrap();
        assert_eq!(u32_at(elst, 4), 1);
        assert_eq!(u64_at(elst, 16) as i64, 4800 - 4 * 1024);

        // Audio that starts after the video: the clip is silent until it does.
        let late = audio(50);
        let file = write(
            &clip(),
            &[AudioTrack {
                title: "Desktop",
                config: &[0x11, 0x90],
                packets: &late,
            }],
        );
        let elst = find(tracks(&file)[1], &[b"edts", b"elst"]).unwrap();
        assert_eq!(u32_at(elst, 4), 2);
        assert_eq!((u64_at(elst, 8), u64_at(elst, 16) as i64), (50, -1));
    }

    #[test]
    fn titles_audio_tracks_and_plays_the_first() {
        let packets = audio(0);
        let track = |title| AudioTrack {
            title,
            config: &[0x11, 0x90],
            packets: &packets,
        };
        let file = write(&clip(), &[track("Desktop"), track("Discord")]);
        let tracks = tracks(&file);
        assert_eq!(tracks.len(), 3);
        for (trak, title, enabled) in [(tracks[1], "Desktop", 3), (tracks[2], "Discord", 2)] {
            assert_eq!(find(trak, &[b"udta", b"name"]).unwrap(), title.as_bytes());
            let tkhd = find(trak, &[b"tkhd"]).unwrap();
            assert_eq!(tkhd[3], enabled, "{title}");
            // No edit list: it starts with the video.
            assert!(find(trak, &[b"edts"]).is_none());
            let stsd = find(stbl(trak), &[b"stsd"]).unwrap();
            // The encoder's config, in the decoder-specific-info descriptor.
            assert!(stsd.windows(4).any(|w| w == [0x05, 2, 0x11, 0x90]));
        }
    }

    #[test]
    fn interleaves_the_tracks_a_second_at_a_time() {
        let packets = audio(0);
        let file = write(
            &clip(),
            &[AudioTrack {
                title: "Desktop",
                config: &[0x11, 0x90],
                packets: &packets,
            }],
        );
        let offsets = |trak| {
            let co64 = find(stbl(trak), &[b"co64"]).unwrap();
            (0..u32_at(co64, 4) as usize)
                .map(|i| u64_at(co64, 8 + i * 8))
                .collect::<Vec<_>>()
        };
        let (video, audio) = (offsets(tracks(&file)[0]), offsets(tracks(&file)[1]));
        assert_eq!((video.len(), audio.len()), (2, 3));
        // Video's first second, audio's, then the next of each.
        assert!(video[0] < audio[0] && audio[0] < video[1] && video[1] < audio[1]);
    }

    #[test]
    fn writes_long_descriptor_lengths() {
        assert_eq!(descriptor(5, &[1, 2]), [5, 2, 1, 2]);
        let long = descriptor(5, &[0; 200]);
        assert_eq!(&long[..3], &[5, 0x81, 0x48]);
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
        assert!(write_mp4(&mut out, &track(&[]), &[]).is_err());
        assert!(write_mp4(&mut out, &track(&frames[1..]), &[]).is_err());
    }
}
