//! Cuts part of a clip into a new MP4 without decoding it: the samples are copied as they are, and
//! an edit list trims the cut to the exact start and end.
//!
//! Video can only start decoding at a keyframe, so the video is copied from the keyframe at or
//! before the start (recordings have one every second: see crate::video::encode), and its edit
//! list skips to the start, so players decode the frames before it without showing them. Each
//! audio track is copied from the packet before the one the start falls in (AAC needs the packet
//! before to decode one cleanly) and trimmed the same way. Each audio track keeps its title; one
//! with no sound in the cut (it starts after the cut ends, or ends before it starts) is left out.
//!
//! It reads MP4s as [`crate::mux`] writes them: frames decoded in the order they're shown (no
//! composition offsets), each track with at most one edit that plays its media.

use std::fs::File;
use std::io::{self, BufWriter, Read, Seek, SeekFrom};
use std::path::Path;

use crate::mux::{self, Kind, Sample, Track};

/// What was cut.
#[derive(Clone, Debug, PartialEq)]
pub struct Cut {
    /// Where in the recording it starts, in seconds: the start of the frame showing at the start
    /// asked for, so up to a frame before it.
    pub start_sec: f64,
    /// How long the cut plays, in seconds.
    pub duration_sec: f64,
    /// How many audio tracks it has: the recording's with sound in the cut.
    pub audio_tracks: usize,
}

/// Cuts `start_sec..end_sec` of the MP4 at `input` into a new one at `output`, replacing it.
pub fn cut(input: &Path, output: &Path, start_sec: f64, end_sec: f64) -> Result<Cut, String> {
    let mut file = File::open(input).map_err(|e| format!("Couldn't open the recording: {e}"))?;
    let movie = read_movie(&mut file)?;
    if movie
        .tracks
        .iter()
        .any(|t| t.samples.iter().any(|s| s.composition != 0))
    {
        return Err("The recording's video has B-frames, which can't be cut here".into());
    }
    let length = movie.duration_sec();
    let video = movie
        .tracks
        .iter()
        .find(|t| &t.handler == b"vide")
        .ok_or("The recording has no video")?;
    // From the start of the frame showing at the start, so that frame is the cut's first: a player
    // drops a frame that starts before the cut does, even by a millisecond.
    let start_sec = if start_sec < length {
        video.showing_at(&movie, start_sec.max(0.0))
    } else {
        start_sec
    };
    // `min` would turn a NaN end into the recording's length, so a NaN is left to be refused.
    let end_sec = if end_sec.is_nan() {
        end_sec
    } else {
        end_sec.min(length)
    };
    if !start_sec.is_finite() || !end_sec.is_finite() || end_sec <= start_sec {
        return Err(format!(
            "The cut ({start_sec:.2}s to {end_sec:.2}s) isn't inside the recording ({length:.2}s long)"
        ));
    }

    let mut tracks = vec![copy(
        &mut file,
        video,
        pick_video(video, &movie, start_sec, end_sec)?,
    )?];
    let mut audio_tracks = 0;
    for source in &movie.tracks {
        let picked = match &source.handler {
            b"soun" => match pick_audio(source, &movie, start_sec, end_sec)? {
                Some(picked) => picked,
                // The cut is all before this track starts or after it ends.
                None => continue,
            },
            _ => continue,
        };
        if source.handler == *b"soun" {
            audio_tracks += 1;
        }
        tracks.push(copy(&mut file, source, picked)?);
    }

    // Written next to it, then moved into place, so a failed cut never leaves half a file.
    let partial = output.with_extension("partial");
    let written = File::create(&partial).and_then(|file| {
        let mut out = BufWriter::new(file);
        mux::write_tracks(&mut out, &tracks)?;
        io::Write::flush(&mut out)?;
        out.into_inner().map_err(|e| e.into_error())?.sync_all()
    });
    if let Err(error) = written.and_then(|()| std::fs::rename(&partial, output)) {
        let _ = std::fs::remove_file(&partial);
        return Err(format!("Couldn't write the cut: {error}"));
    }
    Ok(Cut {
        start_sec,
        duration_sec: end_sec - start_sec,
        audio_tracks,
    })
}

/// The samples of one track a cut takes, and how it's trimmed.
struct Picked {
    /// `first..end` of the track's samples.
    first: usize,
    end: usize,
    /// As [`Track::start`]: negative to skip into the first sample, positive to wait for it.
    start: i64,
    /// How long the track plays, in its timescale.
    length: u64,
}

/// The video from the keyframe at or before the start to the last frame shown before the end.
fn pick_video(track: &SourceTrack, movie: &Movie, start: f64, end: f64) -> Result<Picked, String> {
    let (from, to) = (track.media_time(movie, start), track.media_time(movie, end));
    let samples = &track.samples;
    if samples.is_empty() {
        return Err("The recording's video has no frames".into());
    }
    // The frame showing at `from` (the first, if it's before them all), then back to a keyframe.
    let showing = samples
        .partition_point(|s| s.time <= from)
        .saturating_sub(1);
    let first = (0..=showing)
        .rev()
        .find(|&i| samples[i].keyframe)
        .ok_or("The recording's video doesn't start on a keyframe")?;
    let end = samples.partition_point(|s| s.time < to).max(showing + 1);
    Ok(Picked {
        first,
        end,
        start: samples[first].time - from,
        length: (to - from) as u64,
    })
}

/// An audio track's packets from the one before the start's to the one the end falls in. `None`
/// if it has none there.
fn pick_audio(
    track: &SourceTrack,
    movie: &Movie,
    start: f64,
    end: f64,
) -> Result<Option<Picked>, String> {
    let (from, to) = (track.media_time(movie, start), track.media_time(movie, end));
    let samples = &track.samples;
    // The packets that play in the cut, then the one before them too.
    let inside = samples.partition_point(|s| s.time + i64::from(s.duration) <= from);
    let end = samples.partition_point(|s| s.time < to);
    if inside >= end {
        return Ok(None);
    }
    let first = inside.saturating_sub(1);
    Ok(Some(Picked {
        first,
        end,
        start: samples[first].time - from,
        length: (to - from) as u64,
    }))
}

/// The picked samples of `source`, read from the file, as a track to write.
fn copy(file: &mut File, source: &SourceTrack, picked: Picked) -> Result<Track, String> {
    let samples = source.samples[picked.first..picked.end]
        .iter()
        .map(|s| {
            let mut data = vec![0; s.size as usize];
            file.seek(SeekFrom::Start(s.offset))
                .and_then(|_| file.read_exact(&mut data))
                .map_err(|e| format!("Couldn't read the recording: {e}"))?;
            Ok(Sample {
                data,
                duration: s.duration,
                keyframe: s.keyframe,
            })
        })
        .collect::<Result<_, String>>()?;
    Ok(Track {
        kind: Kind::Copied {
            handler: source.handler,
            title: source.title.clone(),
            entry: source.entry.clone(),
            media_header: source.media_header.clone(),
            size: source.size,
        },
        timescale: source.timescale,
        samples,
        start: picked.start,
        length: Some(picked.length),
    })
}

pub(crate) struct Movie {
    pub timescale: u32,
    pub duration: u64,
    pub tracks: Vec<SourceTrack>,
}

impl Movie {
    fn duration_sec(&self) -> f64 {
        self.duration as f64 / f64::from(self.timescale)
    }
}

pub(crate) struct SourceTrack {
    pub handler: [u8; 4],
    pub title: String,
    pub timescale: u32,
    pub size: (u32, u32),
    /// The `stsd` entry (`avc1`, `mp4a`…), whole.
    pub entry: Vec<u8>,
    pub media_header: Vec<u8>,
    /// How long the movie plays before the track starts, in the movie's timescale.
    pub empty: u64,
    /// Where in its media the track starts playing, in its timescale.
    pub skip: i64,
    /// In the order they're decoded.
    pub samples: Vec<SourceSample>,
}

impl SourceTrack {
    /// When, in seconds into the movie, the frame showing at `sec` starts: `sec` itself if it's
    /// before the first frame.
    fn showing_at(&self, movie: &Movie, sec: f64) -> f64 {
        let at = self.media_time(movie, sec);
        let showing = self.samples.partition_point(|s| s.time <= at);
        let Some(frame) = showing.checked_sub(1).map(|i| &self.samples[i]) else {
            return sec;
        };
        let empty = self.empty as f64 / f64::from(movie.timescale);
        let starts = empty + (frame.time - self.skip) as f64 / f64::from(self.timescale);
        if starts >= 0.0 { starts } else { sec }
    }

    /// Where `sec` into the movie is in the track's media, in its timescale.
    fn media_time(&self, movie: &Movie, sec: f64) -> i64 {
        let empty = self.empty as f64 / f64::from(movie.timescale);
        ((sec - empty) * f64::from(self.timescale)).round() as i64 + self.skip
    }
}

pub(crate) struct SourceSample {
    pub offset: u64,
    pub size: u32,
    /// When it's decoded, in the track's timescale.
    pub time: i64,
    /// How long after it's decoded it's shown (`ctts`), in the track's timescale: 0 without
    /// B-frames, which is all [`cut`] takes.
    pub composition: i32,
    pub duration: u32,
    pub keyframe: bool,
}

/// The movie's header, read from the file's `moov` (wherever it is).
pub(crate) fn read_movie(file: &mut File) -> Result<Movie, String> {
    let moov = read_top_box(file, b"moov")?.ok_or("The recording has no header (moov)")?;
    let mvhd = find(&moov, &[b"mvhd"]).ok_or("The recording has no movie header")?;
    let mut r = Reader::new(mvhd);
    let version = r.u8()?;
    r.skip(3)?;
    let (timescale, duration) = if version == 1 {
        r.skip(16)?;
        (r.u32()?, r.u64()?)
    } else {
        r.skip(8)?;
        (r.u32()?, u64::from(r.u32()?))
    };
    let tracks = boxes(&moov)
        .filter(|(kind, _)| kind == b"trak")
        .map(|(_, trak)| read_track(trak, timescale))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Movie {
        timescale,
        duration,
        tracks,
    })
}

fn read_track(trak: &[u8], movie_timescale: u32) -> Result<SourceTrack, String> {
    let missing = |what: &str| format!("A track of the recording has no {what}");
    let mdia = find(trak, &[b"mdia"]).ok_or_else(|| missing("media"))?;
    let hdlr = find(mdia, &[b"hdlr"]).ok_or_else(|| missing("handler"))?;
    let handler: [u8; 4] = hdlr
        .get(8..12)
        .and_then(|h| h.try_into().ok())
        .ok_or_else(|| missing("handler"))?;
    let hdlr_name = hdlr
        .get(24..)
        .map(|name| {
            String::from_utf8_lossy(name.split(|&b| b == 0).next().unwrap_or(&[])).into_owned()
        })
        .unwrap_or_default();
    let title = find(trak, &[b"udta", b"name"])
        .map(|name| String::from_utf8_lossy(name).into_owned())
        .unwrap_or(hdlr_name);

    let mdhd = find(mdia, &[b"mdhd"]).ok_or_else(|| missing("media header"))?;
    let mut r = Reader::new(mdhd);
    let version = r.u8()?;
    r.skip(3 + if version == 1 { 16 } else { 8 })?;
    let timescale = r.u32()?;

    let tkhd = find(trak, &[b"tkhd"]).ok_or_else(|| missing("track header"))?;
    let size = match tkhd.len().checked_sub(8) {
        Some(at) => {
            let mut r = Reader::new(&tkhd[at..]);
            (r.u32()? >> 16, r.u32()? >> 16)
        }
        None => (0, 0),
    };

    let (empty, skip) = match find(trak, &[b"edts", b"elst"]) {
        Some(elst) => read_edits(elst, movie_timescale)?,
        None => (0, 0),
    };

    let minf = find(mdia, &[b"minf"]).ok_or_else(|| missing("media information"))?;
    let media_header = whole_box(
        minf,
        if &handler == b"vide" {
            b"vmhd"
        } else {
            b"smhd"
        },
    )
    .unwrap_or_default();
    let stbl = find(minf, &[b"stbl"]).ok_or_else(|| missing("sample table"))?;
    let stsd = find(stbl, &[b"stsd"]).ok_or_else(|| missing("sample description"))?;
    let entry = stsd
        .get(8..)
        .and_then(|entries| boxes_whole(entries).next())
        .ok_or_else(|| missing("sample description"))?
        .to_vec();
    let mut samples = read_samples(stbl)?;
    if let Some(ctts) = find(stbl, &[b"ctts"]) {
        // Version 0's offsets are unsigned but written as signed by most muxers, as version 1's
        // are: either way, read as signed.
        let mut r = Reader::new(ctts);
        r.skip(4)?;
        let mut at = 0;
        for _ in 0..r.u32()? {
            let (count, offset) = (r.u32()? as usize, r.u32()? as i32);
            for sample in samples.iter_mut().skip(at).take(count) {
                sample.composition = offset;
            }
            at += count;
        }
    }
    Ok(SourceTrack {
        handler,
        title,
        timescale,
        size,
        entry,
        media_header,
        empty,
        skip,
        samples,
    })
}

/// How long the movie plays before the track (its empty edits), and where in its media the one
/// edit that plays it starts.
fn read_edits(elst: &[u8], _movie_timescale: u32) -> Result<(u64, i64), String> {
    let mut r = Reader::new(elst);
    let version = r.u8()?;
    r.skip(3)?;
    let (mut empty, mut skip, mut played) = (0, 0, 0);
    for _ in 0..r.u32()? {
        let (duration, media_time) = if version == 1 {
            (r.u64()?, r.u64()? as i64)
        } else {
            (u64::from(r.u32()?), i64::from(r.u32()? as i32))
        };
        r.skip(4)?;
        if media_time == -1 {
            if played == 0 {
                empty += duration;
            }
        } else {
            played += 1;
            if played == 1 {
                skip = media_time;
            }
        }
    }
    if played > 1 {
        return Err("The recording's edit list can't be cut here".into());
    }
    Ok((empty, skip))
}

/// Every sample's place in the file, size, time and whether it's a keyframe.
fn read_samples(stbl: &[u8]) -> Result<Vec<SourceSample>, String> {
    let table = |kind: &[u8; 4]| find(stbl, &[kind]);
    let stsz = table(b"stsz").ok_or("The recording has no sample sizes")?;
    let mut r = Reader::new(stsz);
    r.skip(4)?;
    let fixed = r.u32()?;
    let count = r.u32()? as usize;
    let sizes = (0..count)
        .map(|_| if fixed != 0 { Ok(fixed) } else { r.u32() })
        .collect::<Result<Vec<_>, _>>()?;

    let mut durations = Vec::with_capacity(count);
    let mut r = Reader::new(table(b"stts").ok_or("The recording has no sample times")?);
    r.skip(4)?;
    for _ in 0..r.u32()? {
        let (n, duration) = (r.u32()?, r.u32()?);
        durations.extend(std::iter::repeat_n(duration, n as usize));
    }

    // No stss: every sample is a keyframe.
    let keyframes = match table(b"stss") {
        Some(stss) => {
            let mut r = Reader::new(stss);
            r.skip(4)?;
            let n = r.u32()?;
            let mut keyframes = vec![false; count];
            for _ in 0..n {
                if let Some(k) = keyframes.get_mut((r.u32()? as usize).wrapping_sub(1)) {
                    *k = true;
                }
            }
            keyframes
        }
        None => vec![true; count],
    };

    let chunk_offsets: Vec<u64> = if let Some(co64) = table(b"co64") {
        let mut r = Reader::new(co64);
        r.skip(4)?;
        (0..r.u32()?).map(|_| r.u64()).collect::<Result<_, _>>()?
    } else {
        let mut r = Reader::new(table(b"stco").ok_or("The recording has no chunk offsets")?);
        r.skip(4)?;
        (0..r.u32()?)
            .map(|_| r.u32().map(u64::from))
            .collect::<Result<_, _>>()?
    };
    let mut r = Reader::new(table(b"stsc").ok_or("The recording has no chunk table")?);
    r.skip(4)?;
    let runs = (0..r.u32()?)
        .map(|_| {
            let run = (r.u32()?, r.u32()?);
            r.skip(4)?;
            Ok(run)
        })
        .collect::<Result<Vec<_>, String>>()?;

    let mut samples = Vec::with_capacity(count);
    let mut time = 0i64;
    let mut n = 0;
    for (chunk, &offset) in chunk_offsets.iter().enumerate() {
        let chunk = chunk as u32 + 1;
        let per_chunk = runs
            .iter()
            .rev()
            .find(|&&(first, _)| first <= chunk)
            .map_or(0, |&(_, per)| per);
        let mut offset = offset;
        for _ in 0..per_chunk {
            if n >= count {
                break;
            }
            let duration = *durations
                .get(n)
                .ok_or("The recording's sample times are short")?;
            samples.push(SourceSample {
                offset,
                size: sizes[n],
                time,
                composition: 0,
                duration,
                keyframe: keyframes[n],
            });
            offset += u64::from(sizes[n]);
            time += i64::from(duration);
            n += 1;
        }
    }
    if n != count {
        return Err("The recording's sample table doesn't add up".into());
    }
    Ok(samples)
}

/// The contents of the first top-level box of `kind` in the file.
fn read_top_box(file: &mut File, kind: &[u8; 4]) -> Result<Option<Vec<u8>>, String> {
    let fail = |e: io::Error| format!("Couldn't read the recording: {e}");
    let length = file.metadata().map_err(fail)?.len();
    let mut at = 0u64;
    while at + 8 <= length {
        file.seek(SeekFrom::Start(at)).map_err(fail)?;
        let mut header = [0u8; 16];
        file.read_exact(&mut header[..8]).map_err(fail)?;
        let mut size = u64::from(u32::from_be_bytes(header[..4].try_into().unwrap()));
        let mut header_len = 8;
        if size == 1 {
            file.read_exact(&mut header[8..]).map_err(fail)?;
            size = u64::from_be_bytes(header[8..].try_into().unwrap());
            header_len = 16;
        } else if size == 0 {
            size = length - at;
        }
        if size < header_len {
            return Err("The recording isn't an MP4".into());
        }
        if &header[4..8] == kind {
            let mut contents = vec![0; (size - header_len) as usize];
            file.read_exact(&mut contents).map_err(fail)?;
            return Ok(Some(contents));
        }
        at += size;
    }
    Ok(None)
}

/// The boxes in `data`, each as its kind and contents.
fn boxes(data: &[u8]) -> impl Iterator<Item = ([u8; 4], &[u8])> {
    boxes_whole(data).filter_map(|whole| {
        let header = if u32::from_be_bytes(whole[..4].try_into().ok()?) == 1 {
            16
        } else {
            8
        };
        Some((whole[4..8].try_into().ok()?, &whole[header..]))
    })
}

/// The boxes in `data`, each whole (its header included).
fn boxes_whole(data: &[u8]) -> impl Iterator<Item = &[u8]> {
    let mut at = 0usize;
    std::iter::from_fn(move || {
        let header = data.get(at..at + 8)?;
        let mut size = u32::from_be_bytes(header[..4].try_into().ok()?) as usize;
        if size == 1 {
            size = u64::from_be_bytes(data.get(at + 8..at + 16)?.try_into().ok()?) as usize;
        } else if size == 0 {
            size = data.len() - at;
        }
        let whole = data.get(at..at.checked_add(size)?)?;
        if size < 8 {
            return None;
        }
        at += size;
        Some(whole)
    })
}

/// The contents of the first box on `path`, going down a level for each.
pub(crate) fn find<'a>(data: &'a [u8], path: &[&[u8; 4]]) -> Option<&'a [u8]> {
    path.iter().try_fold(data, |data, kind| {
        boxes(data)
            .find(|(k, _)| k == *kind)
            .map(|(_, contents)| contents)
    })
}

/// The first box of `kind` in `data`, whole.
fn whole_box(data: &[u8], kind: &[u8; 4]) -> Option<Vec<u8>> {
    boxes_whole(data)
        .find(|whole| &whole[4..8] == kind)
        .map(<[u8]>::to_vec)
}

/// Reads big-endian values off the front of a box's contents.
struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self(data)
    }

    fn take(&mut self, n: usize) -> Result<&'a [u8], String> {
        if self.0.len() < n {
            return Err("The recording's header is cut short".into());
        }
        let (taken, rest) = self.0.split_at(n);
        self.0 = rest;
        Ok(taken)
    }

    fn skip(&mut self, n: usize) -> Result<(), String> {
        self.take(n).map(drop)
    }

    fn u8(&mut self) -> Result<u8, String> {
        Ok(self.take(1)?[0])
    }

    fn u32(&mut self) -> Result<u32, String> {
        Ok(u32::from_be_bytes(self.take(4)?.try_into().unwrap()))
    }

    fn u64(&mut self) -> Result<u64, String> {
        Ok(u64::from_be_bytes(self.take(8)?.try_into().unwrap()))
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::time::Duration;

    use super::*;
    use crate::mux::{AudioTrack, VideoTrack, write_mp4};
    use crate::{Packet, Timestamp};

    const MS: i64 = Timestamp::TICKS_PER_SECOND / 1000;

    /// Four seconds at 60 fps, a keyframe every second, each frame's slice holding its number.
    fn frames() -> Vec<Packet> {
        (0..240)
            .map(|i: i64| {
                let keyframe = i % 60 == 0;
                let mut data = vec![0, 0, 0, 1];
                if keyframe {
                    data.extend_from_slice(&[0x67, 0x64, 0x00, 0x28, 0, 0, 0, 1, 0x68, 0xee]);
                    data.extend_from_slice(&[0, 0, 0, 1, 0x65]);
                } else {
                    data.push(0x41);
                }
                data.extend_from_slice(&(i as u16).to_be_bytes());
                Packet {
                    pts: Timestamp(i * 1000 * MS / 60),
                    keyframe,
                    data: Arc::from(data),
                }
            })
            .collect()
    }

    /// Four and a bit seconds of audio packets, each holding its number.
    fn audio() -> Vec<Packet> {
        let length = Timestamp::TICKS_PER_SECOND * 1024 / 48_000;
        (0..200)
            .map(|n: i64| Packet {
                pts: Timestamp(n * length),
                keyframe: true,
                data: Arc::from((n as u16).to_be_bytes().to_vec()),
            })
            .collect()
    }

    fn recording(dir: &Path) -> std::path::PathBuf {
        let path = dir.join("recording.mp4");
        let (frames, audio) = (frames(), audio());
        let tracks = [
            AudioTrack {
                title: "Mix",
                config: &[0x11, 0x90],
                packets: &audio,
            },
            AudioTrack {
                title: "Discord",
                config: &[0x11, 0x90],
                packets: &audio,
            },
        ];
        let mut file = File::create(&path).unwrap();
        write_mp4(
            &mut file,
            &VideoTrack {
                size: (1280, 720),
                frames: &frames,
                last_duration: Duration::from_millis(16),
            },
            &tracks,
        )
        .unwrap();
        path
    }

    fn dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("clipper-cut-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// The number each sample of a track holds, as `frames` and `audio` wrote them.
    fn numbers(file: &mut File, track: &SourceTrack) -> Vec<u16> {
        track
            .samples
            .iter()
            .map(|s| {
                let mut data = vec![0; s.size as usize];
                file.seek(SeekFrom::Start(s.offset)).unwrap();
                file.read_exact(&mut data).unwrap();
                u16::from_be_bytes(data[data.len() - 2..].try_into().unwrap())
            })
            .collect()
    }

    #[test]
    fn copies_from_the_keyframe_before_and_trims_to_the_frame_showing() {
        let dir = dir("trim");
        let input = recording(&dir);
        let output = dir.join("cut.mp4");
        // 1.5s is frame 90, whose keyframe is frame 60; 1.51 shows frame 90 too.
        let cut = cut(&input, &output, 1.51, 2.5).unwrap();
        assert_eq!(cut.audio_tracks, 2);
        assert!((cut.duration_sec - 1.0).abs() < 1e-3, "{cut:?}");

        let mut file = File::open(&output).unwrap();
        let movie = read_movie(&mut file).unwrap();
        assert!((movie.duration_sec() - 1.0).abs() < 2e-3);
        let video = &movie.tracks[0];
        assert_eq!(&video.handler, b"vide");
        assert_eq!(video.size, (1280, 720));
        let shown = numbers(&mut file, video);
        // From the keyframe to the last frame shown before 2.5s (frame 149).
        assert_eq!(shown.first(), Some(&60));
        assert_eq!(shown.last(), Some(&149));
        assert!(video.samples[0].keyframe && !video.samples[1].keyframe);
        // The edit skips the 30 frames before 1.5s: half a second at 90 kHz.
        assert_eq!(video.skip, 45_000);

        let titles: Vec<&str> = movie.tracks[1..].iter().map(|t| t.title.as_str()).collect();
        assert_eq!(titles, ["Mix", "Discord"]);
        for audio in &movie.tracks[1..] {
            assert_eq!(&audio.handler, b"soun");
            let packets = numbers(&mut file, audio);
            // 1.5s (72000 at 48 kHz) is in packet 70 (71680..72704).
            assert_eq!(
                packets.first(),
                Some(&69),
                "the packet before, to decode cleanly"
            );
            assert_eq!(audio.skip, 72_000 - 69 * 1024);
            // 2.5s (120000) is in packet 117.
            assert_eq!(packets.last(), Some(&117));
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn starts_on_a_keyframe_with_nothing_to_skip() {
        let dir = dir("keyframe");
        let input = recording(&dir);
        let output = dir.join("cut.mp4");
        cut(&input, &output, 2.0, 3.0).unwrap();
        let mut file = File::open(&output).unwrap();
        let movie = read_movie(&mut file).unwrap();
        assert_eq!(numbers(&mut file, &movie.tracks[0]).first(), Some(&120));
        assert_eq!(movie.tracks[0].skip, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn leaves_out_an_audio_track_that_ends_before_the_cut() {
        let dir = dir("short-track");
        let input = dir.join("recording.mp4");
        let (frames, audio) = (frames(), audio());
        let tracks = [
            AudioTrack {
                title: "Mix",
                config: &[0x11, 0x90],
                packets: &audio,
            },
            // About a second long.
            AudioTrack {
                title: "Discord",
                config: &[0x11, 0x90],
                packets: &audio[..50],
            },
        ];
        write_mp4(
            &mut File::create(&input).unwrap(),
            &VideoTrack {
                size: (1280, 720),
                frames: &frames,
                last_duration: Duration::from_millis(16),
            },
            &tracks,
        )
        .unwrap();
        let output = dir.join("cut.mp4");
        let cut = cut(&input, &output, 2.0, 3.0).unwrap();
        assert_eq!(cut.audio_tracks, 1);
        let movie = read_movie(&mut File::open(&output).unwrap()).unwrap();
        let titles: Vec<&str> = movie.tracks[1..].iter().map(|t| t.title.as_str()).collect();
        assert_eq!(titles, ["Mix"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_a_cut_outside_the_recording() {
        let dir = dir("outside");
        let input = recording(&dir);
        let output = dir.join("cut.mp4");
        assert!(cut(&input, &output, 5.0, 6.0).is_err());
        assert!(cut(&input, &output, 2.0, 2.0).is_err());
        assert!(cut(&input, &output, f64::NAN, 2.0).is_err());
        assert!(cut(&input, &output, 1.0, f64::NAN).is_err());
        assert!(!output.exists());
        assert!(cut(&dir.join("missing.mp4"), &output, 0.0, 1.0).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
