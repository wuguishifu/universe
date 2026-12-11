//! Gemini proxies, made on this PC: a small, low frame rate copy of a recording that
//! clipper-service sends to Gemini instead of the original, and the recording's thumbnail, both
//! from one decode of the original.
//!
//! clipper-service makes the same proxy with FFmpeg if this one isn't there or isn't right, so this
//! matches its encode (`proxyRequest` in clipper-service's pipeline requests): video scaled to fit
//! the spec's size (aspect kept, even dimensions), one frame every 1/fps seconds, H.264 Main at the
//! spec's bitrate (peaks to half again) with a keyframe every `gop` frames; the first audio track
//! (the mix) as mono AAC; nothing else. Times in the proxy are times in the original as FFmpeg
//! sees it ([`source`]), as clips are cut from the original with FFmpeg by what Gemini says about
//! the proxy.
//!
//! The original is decoded on the GPU and scaled there ([`video`]); the proxy's video is encoded in
//! software, so it's the same on every PC. It runs on a background-priority thread and a
//! low-priority GPU context, as it's made after a game session, maybe while another starts.

mod audio;
mod source;
mod video;

use std::fs::File;
use std::io::{self, BufWriter};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::System::Threading::{
    GetCurrentThread, SetThreadPriority, THREAD_MODE_BACKGROUND_BEGIN, THREAD_MODE_BACKGROUND_END,
};
use windows::core::Interface;

use crate::Timestamp;
use crate::cut::read_movie;
use crate::mux::{self, Kind, Sample, Track};
use crate::video::encode::start_media_foundation;
use crate::video::{h264, thumbnail};
use source::{Source, Timeline};
use video::{Decoder, EncodeSettings, Encoder, Frame, Scaler};

const TICKS: i64 = Timestamp::TICKS_PER_SECOND;

/// How to make a proxy, as clipper-service asks for it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxySpec {
    /// The largest the video can be; it's scaled down to fit, never up.
    pub max_width: u32,
    pub max_height: u32,
    /// Frames a second.
    pub fps: u32,
    /// Frames from one keyframe to the next.
    pub gop: u32,
    /// The video's average bitrate, in kbps: what's left of the size budget for this clip's
    /// length once the audio's taken out.
    pub video_kbps: u32,
    /// The most the video's bitrate can peak at, in kbps (FFmpeg's `-maxrate`).
    pub max_video_kbps: u32,
    /// Mono AAC's bitrate, in kbps: 48 to 192, in steps of 8.
    pub audio_kbps: u32,
    /// The largest proxy clipper-service takes.
    pub max_bytes: u64,
    /// Which encode this is, so clipper-service can tell a proxy made to an old spec.
    pub version: u32,
}

/// The thumbnail to take while decoding: as [`thumbnail::jpeg`] makes it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ThumbnailSpec {
    /// The first frame shown at or after this, in seconds (the last frame if there's none).
    pub at_sec: f64,
    /// Scaled down to this wide if it's wider.
    pub max_width: u32,
}

/// A proxy made.
#[derive(Clone, Debug, PartialEq)]
pub struct Proxy {
    pub path: PathBuf,
    /// The thumbnail, a JPEG.
    pub thumbnail: Vec<u8>,
    pub size: (u32, u32),
    pub frames: usize,
    /// How long the proxy plays, in seconds.
    pub duration_sec: f64,
    pub bytes: u64,
    pub has_audio: bool,
    /// The spec's version.
    pub version: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ProxyError {
    /// `cancel` was set.
    Cancelled,
    Failed(String),
}

impl std::fmt::Display for ProxyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Cancelled => f.write_str("Making the proxy was cancelled"),
            Self::Failed(error) => f.write_str(error),
        }
    }
}

impl std::error::Error for ProxyError {}

impl From<String> for ProxyError {
    fn from(error: String) -> Self {
        Self::Failed(error)
    }
}

impl From<&str> for ProxyError {
    fn from(error: &str) -> Self {
        Self::Failed(error.to_owned())
    }
}

/// Where the original's decoded.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Decode {
    /// On the GPU where it can be (it can't for some sizes, e.g. wider than 4096 on many),
    /// decoding again in software if that fails partway.
    Auto,
    /// In software (scaling still on the GPU).
    Software,
}

/// Makes a proxy of the MP4 at `original` at `output` (replacing it), and a thumbnail, to
/// `spec`. Blocking: it takes a few seconds a minute of recording. Setting `cancel` stops it
/// soon after, leaving nothing at `output`.
pub fn make(
    original: &Path,
    output: &Path,
    spec: &ProxySpec,
    thumbnail: ThumbnailSpec,
    cancel: &AtomicBool,
) -> Result<Proxy, ProxyError> {
    make_with(original, output, spec, thumbnail, Decode::Auto, cancel)
}

/// [`make`], decoding as `decode` says.
pub fn make_with(
    original: &Path,
    output: &Path,
    spec: &ProxySpec,
    thumbnail: ThumbnailSpec,
    decode: Decode,
    cancel: &AtomicBool,
) -> Result<Proxy, ProxyError> {
    check(spec)?;
    let _background = Background::begin();
    start_media_foundation()?;

    let mut file = File::open(original).map_err(|e| format!("Couldn't open the recording: {e}"))?;
    let movie = read_movie(&mut file)?;
    let source = Source::new(&movie)?;

    let audio = match source.audio {
        Some((track, timeline)) => {
            audio::encode(&mut file, track, timeline, spec.audio_kbps * 1000, cancel)?
        }
        None => None,
    };
    let video = match encode_video(&mut file, &source, spec, thumbnail, decode, cancel) {
        Err(ProxyError::Failed(error)) if decode == Decode::Auto => {
            tracing::warn!(%error, "couldn't make the proxy on the GPU; decoding in software");
            encode_video(
                &mut file,
                &source,
                spec,
                thumbnail,
                Decode::Software,
                cancel,
            )?
        }
        made => made?,
    };

    let timescale = spec.fps * 1000;
    let mut tracks = vec![Track {
        kind: Kind::Video {
            size: video.size,
            sps: video.sps,
            pps: video.pps,
        },
        timescale,
        samples: video
            .frames
            .iter()
            .map(|frame| Sample {
                data: h264::to_sample(&frame.data),
                duration: 1000,
                keyframe: frame.keyframe,
            })
            .collect(),
        start: video.first_slot * 1000,
        length: None,
    }];
    if let Some(audio) = &audio {
        tracks.push(Track {
            kind: Kind::Audio {
                title: String::new(),
                config: audio.config.clone(),
                channels: 1,
                sample_rate: audio.sample_rate,
                bitrate: spec.audio_kbps * 1000,
            },
            timescale: audio.sample_rate,
            samples: audio
                .packets
                .iter()
                .map(|packet| Sample {
                    data: packet.clone(),
                    duration: crate::audio_encode::SAMPLES_PER_PACKET,
                    keyframe: true,
                })
                .collect(),
            start: audio.start,
            length: None,
        });
    }
    if cancel.load(Ordering::Relaxed) {
        return Err(ProxyError::Cancelled);
    }

    // Written next to it, then moved into place, so a failed proxy never leaves half a file.
    let partial = output.with_extension("partial");
    let written = File::create(&partial).and_then(|file| {
        let mut out = BufWriter::new(file);
        mux::write_tracks(&mut out, &tracks)?;
        io::Write::flush(&mut out)?;
        out.into_inner().map_err(|e| e.into_error())?.sync_all()
    });
    if let Err(error) = written.and_then(|()| std::fs::rename(&partial, output)) {
        let _ = std::fs::remove_file(&partial);
        return Err(format!("Couldn't write the proxy: {error}").into());
    }
    let bytes = std::fs::metadata(output).map_or(0, |m| m.len());
    if bytes > spec.max_bytes {
        let _ = std::fs::remove_file(output);
        return Err(format!(
            "The proxy came out at {bytes} bytes, over the {} it can be",
            spec.max_bytes
        )
        .into());
    }
    let video_end = (video.first_slot + video.frames.len() as i64) as f64 / f64::from(spec.fps);
    let audio_end = audio.as_ref().map_or(0.0, |a| {
        (a.start + (a.packets.len() as i64 * i64::from(crate::audio_encode::SAMPLES_PER_PACKET)))
            as f64
            / f64::from(a.sample_rate)
    });
    Ok(Proxy {
        path: output.to_owned(),
        thumbnail: video.thumbnail,
        size: video.size,
        frames: video.frames.len(),
        duration_sec: video_end.max(audio_end),
        bytes,
        has_audio: audio.is_some(),
        version: spec.version,
    })
}

fn check(spec: &ProxySpec) -> Result<(), ProxyError> {
    let fine = (1..=60).contains(&spec.fps)
        && spec.gop >= 1
        && spec.max_width >= 2
        && spec.max_height >= 2
        && spec.video_kbps >= 1
        && spec.max_video_kbps >= spec.video_kbps
        && spec.max_bytes > 0
        && (48..=192).contains(&spec.audio_kbps);
    if fine {
        Ok(())
    } else {
        Err(format!("The proxy spec can't be made: {spec:?}").into())
    }
}

/// The calling thread at background priority (CPU, I/O and memory), until dropped.
struct Background;

impl Background {
    fn begin() -> Self {
        if let Err(error) =
            unsafe { SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN) }
        {
            tracing::debug!(%error, "couldn't lower the proxy's priority");
        }
        Self
    }
}

impl Drop for Background {
    fn drop(&mut self) {
        let _ = unsafe { SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_END) };
    }
}

/// The size FFmpeg (8 and later)'s `scale=w='min(iw,W)':h='min(ih,H)':
/// force_original_aspect_ratio=decrease:force_divisible_by=2` makes from `input`.
pub fn proxy_size(input: (u32, u32), max: (u32, u32)) -> (u32, u32) {
    let (iw, ih) = (i64::from(input.0.max(1)), i64::from(input.1.max(1)));
    let (max_w, max_h) = (iw.min(i64::from(max.0)), ih.min(i64::from(max.1)));
    // Each side as the other one's would make it (av_rescale: to the nearest), whichever's less.
    let w = max_w.min(source::rescale(max_h, iw, ih));
    let h = max_h.min(source::rescale(max_w, ih, iw));
    // To the nearest even (halves up), unless that's over the most it could be.
    let even = |v: i64, most: i64| {
        let nearest = (v + 1) / 2 * 2;
        (if nearest > most { v / 2 * 2 } else { nearest }).max(2) as u32
    };
    (even(w, max_w), even(h, max_h))
}

/// Which of the proxy's frames a frame shown at `ticks` is the latest candidate for, as FFmpeg's
/// `fps` filter rounds (to the nearest, halves up): it fills every frame from its own to the next
/// frame's.
pub fn slot(ticks: i64, fps: u32) -> i64 {
    (2 * i128::from(ticks) * i128::from(fps) + i128::from(TICKS)).div_euclid(2 * i128::from(TICKS))
        as i64
}

struct Video {
    size: (u32, u32),
    sps: Vec<u8>,
    pps: Vec<u8>,
    frames: Vec<video::Encoded>,
    /// The proxy's frame the first one is, from its start (0 unless the video starts after the
    /// audio).
    first_slot: i64,
    thumbnail: Vec<u8>,
}

/// The size `avc1` says its pictures are (its width and height fields).
fn entry_size(entry: &[u8]) -> Option<(u32, u32)> {
    let field = |at: usize| {
        entry
            .get(at..at + 2)
            .map(|b| u32::from(u16::from_be_bytes([b[0], b[1]])))
    };
    Some((field(32)?, field(34)?)).filter(|&(w, h)| w > 0 && h > 0)
}

fn encode_video(
    file: &mut File,
    source: &Source,
    spec: &ProxySpec,
    thumbnail_spec: ThumbnailSpec,
    decode: Decode,
    cancel: &AtomicBool,
) -> Result<Video, ProxyError> {
    let track = source.video;
    let timeline = source.video_timeline;
    let avc = source::avc_config(&track.entry)?;
    let input = entry_size(&track.entry)
        .or(Some(track.size).filter(|&(w, h)| w > 0 && h > 0))
        .ok_or("The recording's video has no size")?;
    let size = proxy_size(input, (spec.max_width, spec.max_height));

    let gpu = crate::d3d::default_device()?;
    if let Ok(dxgi) = gpu.device.cast::<IDXGIDevice>() {
        // The lowest: a game drawing on the same GPU goes first.
        let _ = unsafe { dxgi.SetGPUThreadPriority(-7) };
    }
    let mut decoder = Decoder::new(&gpu, input, decode == Decode::Auto)?;
    let mut scaler = Scaler::new(&gpu, size)?;
    let mut encoder = Encoder::new(EncodeSettings {
        size,
        fps: spec.fps,
        gop: spec.gop,
        bitrate: spec.video_kbps * 1000,
        max_bitrate: spec.max_video_kbps * 1000,
    })?;
    let mut picker = Picker {
        fps: spec.fps,
        timeline,
        thumbnail_at: (thumbnail_spec.at_sec.max(0.0) * TICKS as f64) as i64,
        thumbnail_max_width: thumbnail_spec.max_width,
        thumbnail: None,
        held: None,
        next: None,
        first: None,
        encoded: Vec::new(),
    };

    let mut end = 0i64;
    for sample in &track.samples {
        if cancel.load(Ordering::Relaxed) {
            return Err(ProxyError::Cancelled);
        }
        let data = source::read_sample(file, sample)?;
        let parameter_sets = if sample.keyframe {
            avc.parameter_sets.as_slice()
        } else {
            &[]
        };
        let annex_b = source::to_annex_b(&data, avc.length_size, parameter_sets);
        let (shown, shown_end) = source::shown(sample);
        end = end.max(timeline.at(shown_end));
        decoder.decode(
            &annex_b,
            timeline.ticks(shown),
            timeline.ticks(i64::from(sample.duration)),
            sample.keyframe,
            &mut |frame| picker.take(frame, &mut scaler, &mut encoder),
        )?;
    }
    decoder.finish(&mut |frame| picker.take(frame, &mut scaler, &mut encoder))?;
    picker.finish(end, &mut scaler, &mut encoder)?;
    let mut frames = std::mem::take(&mut picker.encoded);
    encoder.finish(&mut frames)?;

    let first = frames
        .first()
        .ok_or("The recording has no frames to show")?;
    let (sps, pps) =
        h264::parameter_sets(&first.data).ok_or("The proxy's first frame has no SPS and PPS")?;
    Ok(Video {
        size,
        sps,
        pps,
        frames,
        first_slot: picker.first.unwrap_or(0).max(0),
        thumbnail: picker
            .thumbnail
            .ok_or("The recording has no frames to show")?,
    })
}

/// Picks the decoded frames the proxy shows, as FFmpeg's `fps` filter does: each of the proxy's
/// frames is the latest of the original's whose time rounds to it or before, by timestamp (a
/// recording's frames aren't evenly spaced). And takes the thumbnail on the way.
struct Picker {
    fps: u32,
    timeline: Timeline,
    thumbnail_at: i64,
    thumbnail_max_width: u32,
    thumbnail: Option<Vec<u8>>,
    /// The latest frame, and its scaled pixels once read.
    held: Option<(Frame, Option<Vec<u8>>)>,
    /// The proxy's next frame to fill.
    next: Option<i64>,
    first: Option<i64>,
    encoded: Vec<video::Encoded>,
}

impl Picker {
    fn take(
        &mut self,
        frame: Frame,
        scaler: &mut Scaler,
        encoder: &mut Encoder,
    ) -> Result<(), String> {
        let media = self.timeline.media(frame.time);
        // Before the edit list starts the video: decoded, as later frames need it, not shown.
        if media < self.timeline.skip {
            return Ok(());
        }
        let time = self.timeline.at(media);
        if self.thumbnail.is_none() && time >= self.thumbnail_at {
            self.thumbnail = Some(self.thumbnail_of(&frame, scaler)?);
        }
        let slot = slot(time, self.fps);
        let next = *self.next.get_or_insert(slot);
        self.first.get_or_insert(next);
        self.fill_until(slot, scaler, encoder)?;
        self.held = Some((frame, None));
        Ok(())
    }

    /// Fills the proxy's frames before `slot` with the held frame.
    fn fill_until(
        &mut self,
        slot: i64,
        scaler: &mut Scaler,
        encoder: &mut Encoder,
    ) -> Result<(), String> {
        let Some((frame, pixels)) = &mut self.held else {
            return Ok(());
        };
        let Some(next) = &mut self.next else {
            return Ok(());
        };
        while *next < slot {
            if pixels.is_none() {
                *pixels = Some(scaler.proxy_frame(frame)?);
            }
            encoder.encode(pixels.as_ref().unwrap(), &mut self.encoded)?;
            *next += 1;
        }
        Ok(())
    }

    /// Fills the proxy to `end` (the video's end, in ticks) with the last frame, and takes the
    /// thumbnail from it if none was.
    fn finish(
        &mut self,
        end: i64,
        scaler: &mut Scaler,
        encoder: &mut Encoder,
    ) -> Result<(), String> {
        // The frames up to the one the video's end rounds to, as FFmpeg's `fps` filter does:
        // a last frame that rounds to it isn't shown. At least one, however short the video.
        let next = self.next.unwrap_or(0);
        let none_yet = self.first == Some(next);
        let last = slot(end, self.fps).max(if none_yet { next + 1 } else { 0 });
        self.fill_until(last, scaler, encoder)?;
        if self.thumbnail.is_none()
            && let Some((frame, _)) = self.held.take()
        {
            self.thumbnail = Some(self.thumbnail_of(&frame, scaler)?);
        }
        Ok(())
    }

    fn thumbnail_of(&self, frame: &Frame, scaler: &mut Scaler) -> Result<Vec<u8>, String> {
        let (bgrx, width, height) = scaler.full_frame(frame)?;
        thumbnail::encode(&bgrx, width, height, self.thumbnail_max_width)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scales_to_fit_as_ffmpeg_does() {
        // Each checked against FFmpeg 9.0.
        assert_eq!(proxy_size((1920, 1080), (854, 480)), (854, 480));
        assert_eq!(proxy_size((1280, 720), (854, 480)), (854, 480));
        assert_eq!(proxy_size((3440, 1440), (854, 480)), (854, 358));
        assert_eq!(proxy_size((2560, 1080), (854, 480)), (854, 360));
        assert_eq!(proxy_size((5120, 1440), (854, 480)), (854, 240));
        assert_eq!(proxy_size((1366, 768), (854, 480)), (854, 480));
        assert_eq!(proxy_size((1080, 1920), (854, 480)), (270, 480));
        assert_eq!(proxy_size((1280, 1024), (854, 480)), (600, 480));
        // Never up, so rounding up can't go past the original.
        assert_eq!(proxy_size((640, 360), (854, 480)), (640, 360));
        assert_eq!(proxy_size((641, 361), (854, 480)), (640, 360));
    }

    #[test]
    fn rounds_frames_to_the_nearest_slot() {
        let ms = TICKS / 1000;
        assert_eq!(slot(0, 4), 0);
        assert_eq!(slot(124 * ms, 4), 0);
        // Halfway rounds up.
        assert_eq!(slot(125 * ms, 4), 1);
        assert_eq!(slot(374 * ms, 4), 1);
        assert_eq!(slot(375 * ms, 4), 2);
        assert_eq!(slot(-10 * ms, 4), 0);
    }

    #[test]
    fn reads_the_spec_clipper_service_sends() {
        let spec: ProxySpec = serde_json::from_str(
            r#"{"version":1,"maxWidth":854,"maxHeight":480,"fps":4,"gop":8,"videoKbps":400,
            "maxVideoKbps":600,"audioKbps":64,"maxBytes":18874368,"contentType":"video/mp4"}"#,
        )
        .unwrap();
        assert_eq!(spec.max_video_kbps, 600);
        assert_eq!(spec.max_bytes, 18 * 1024 * 1024);
        assert!(check(&spec).is_ok());
    }

    #[test]
    fn refuses_a_spec_it_cant_make() {
        let spec = ProxySpec {
            max_width: 854,
            max_height: 480,
            fps: 4,
            gop: 8,
            video_kbps: 300,
            max_video_kbps: 450,
            max_bytes: 18 * 1024 * 1024,
            audio_kbps: 64,
            version: 1,
        };
        assert!(check(&spec).is_ok());
        assert!(
            check(&ProxySpec {
                fps: 0,
                ..spec.clone()
            })
            .is_err()
        );
        assert!(
            check(&ProxySpec {
                audio_kbps: 32,
                ..spec
            })
            .is_err()
        );
    }
}
