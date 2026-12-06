//! The replay buffer: one window's video and an audio track per source, captured and encoded
//! inside Clipper and kept in memory, encoded, for the last `window` of time.
//!
//! Video: Windows.Graphics.Capture frames, paced ([`crate::video::pacer`]), converted and
//! H.264-encoded on the GPU ([`crate::video`]). Audio: each source captured ([`crate::audio`]) and
//! AAC-encoded ([`crate::audio_encode`]). Every stream is kept in its own [`ReplayBuffer`], on the
//! one capture clock. Saving a clip writes the buffers out as an MP4 ([`crate::mux`]), then has
//! ffmpeg add a mix of the tracks as the first audio track.
//!
//! Nothing is recorded until a window is picked, or after it closes. A window that's minimized
//! or stops drawing doesn't stop the recording: the video carries on (the last frame repeated,
//! or a stand-in while minimized), so the buffer keeps everything before and after. Changing the
//! window or tracks starts over with empty buffers; so does an error, after a pause.

use std::fs;
use std::io::BufWriter;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::audio::{self, AudioSource, Levels, TrackState, TrackStates};
use crate::audio_encode::AacSink;
use crate::buffer::{Packet, ReplayBuffer};
use crate::d3d;
use crate::mux::{AudioTrack, VideoTrack, write_mp4};
use crate::process;
use crate::time::Timestamp;
use crate::video::capture::WindowCapture;
use crate::video::convert::{Converter, output_size};
use crate::video::encode::{EncodedFrame, EncoderConfig, MfEncoder, VideoEncoder};
use crate::video::pacer::{Fill, Pacer};
use crate::window_list::{WindowInfo, client_area, window_exists, window_minimized};

/// Audio is kept this much longer than video, so it still covers the start of a clip that begins
/// at a keyframe up to a second before the window.
const AUDIO_EXTRA: Duration = Duration::from_secs(2);
/// How long after an error the next run starts.
const RETRY_AFTER: Duration = Duration::from_secs(2);
/// The most capture time between keyframes: a clip starts at most this much before the time
/// asked for.
const KEYFRAME_INTERVAL: Duration = Duration::from_secs(1);

#[derive(Clone, Debug)]
pub struct RecorderConfig {
    /// The ffmpeg executable, for adding the mix when a clip is saved.
    pub ffmpeg: PathBuf,
    /// Where a clip is put together while it's saved; cleared on start.
    pub work_dir: PathBuf,
    /// How far back a clip can go.
    pub window: Duration,
    /// The highest frame rate recorded.
    pub framerate: u32,
    /// The video's bitrate, in bits a second.
    pub video_bitrate: u32,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecorderStatus {
    pub recording: bool,
    /// The window recorded, wherever it is and whatever covers it; `None` until one's picked.
    pub source: Option<WindowInfo>,
    pub tracks: Vec<AudioSource>,
    /// How much a clip saved now would hold.
    pub buffered_seconds: f64,
    pub last_error: Option<String>,
    /// Each track's state, in the order of `tracks`: whether it's captured, and if not, why
    /// (Discord isn't running, the microphone isn't connected). Empty when not recording.
    pub track_states: Vec<TrackState>,
}

/// What a run has recorded, and how to write it out. Saves hold on to the buffers, so a run
/// ending partway through a save doesn't take them away.
struct Run {
    video: Arc<Mutex<ReplayBuffer>>,
    /// One per track, in the order of `tracks`.
    audio: Arc<Mutex<Vec<ReplayBuffer>>>,
    /// Each track's AAC configuration, for the MP4.
    audio_configs: Vec<Vec<u8>>,
    size: (u32, u32),
    /// This run's levels and track states. Each run has its own, read through the current run,
    /// so a run that's stopping can't show its values against the next run's tracks.
    levels: Levels,
    track_states: TrackStates,
    tracks: Vec<AudioSource>,
}

#[derive(Default)]
struct State {
    source: Option<WindowInfo>,
    tracks: Vec<AudioSource>,
    run: Option<Run>,
    last_error: Option<String>,
}

struct Shared {
    config: RecorderConfig,
    state: Mutex<State>,
    /// Set by stop(): the supervisor ends.
    stop: AtomicBool,
    /// Set by set_capture(): the current run ends and the next starts right away.
    restart: AtomicBool,
    /// Numbers saves, so two at once don't share a file.
    saves: AtomicU64,
}

impl Shared {
    /// Whether the run should end because it was asked to.
    fn interrupted(&self) -> bool {
        self.stop.load(Ordering::Relaxed) || self.restart.load(Ordering::Relaxed)
    }
}

pub struct Recorder {
    shared: Arc<Shared>,
}

fn no_window(command: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Runs ffmpeg with `args` to the end, tied to Clipper so it doesn't outlive it.
fn run_ffmpeg(ffmpeg: &Path, args: &[String]) -> Result<Output, String> {
    let child = no_window(&mut Command::new(ffmpeg))
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("couldn't run ffmpeg ({}): {e}", ffmpeg.display()))?;
    {
        use std::os::windows::io::AsRawHandle;
        process::kill_with_clipper(windows::Win32::Foundation::HANDLE(child.as_raw_handle()));
    }
    child
        .wait_with_output()
        .map_err(|e| format!("ffmpeg failed: {e}"))
}

/// Why there's nothing to save from `window` yet.
fn nothing_recorded(window: &WindowInfo) -> String {
    format!(
        "Nothing recorded yet from \"{}\". Recording starts over when you switch windows.",
        window.title
    )
}

/// What a save takes from a run: the packets for the clip, and how to write them.
struct Snapshot {
    video: Vec<Packet>,
    audio: Vec<Vec<Packet>>,
    audio_configs: Vec<Vec<u8>>,
    size: (u32, u32),
    tracks: Vec<AudioSource>,
}

impl Recorder {
    /// Starts recording `source` with an audio track per entry in `tracks`; with no source, waits
    /// for one ([`Recorder::set_capture`]).
    pub fn start(
        config: RecorderConfig,
        source: Option<WindowInfo>,
        tracks: Vec<AudioSource>,
    ) -> Self {
        let _ = fs::remove_dir_all(&config.work_dir);
        let shared = Arc::new(Shared {
            config,
            state: Mutex::new(State {
                source,
                tracks,
                ..State::default()
            }),
            stop: AtomicBool::new(false),
            restart: AtomicBool::new(false),
            saves: AtomicU64::new(0),
        });
        let supervisor = shared.clone();
        thread::Builder::new()
            .name("recorder".into())
            .spawn(move || supervise(&supervisor))
            .expect("couldn't start the recorder thread");
        Self { shared }
    }

    pub fn status(&self) -> RecorderStatus {
        let state = self.shared.state.lock().unwrap();
        RecorderStatus {
            recording: state.run.is_some(),
            source: state.source.clone(),
            tracks: state.tracks.clone(),
            buffered_seconds: state.run.as_ref().map_or(0.0, |run| {
                run.video
                    .lock()
                    .unwrap()
                    .span()
                    .min(self.shared.config.window)
                    .as_secs_f64()
            }),
            last_error: state.last_error.clone(),
            track_states: state
                .run
                .as_ref()
                .map(|run| run.track_states.lock().unwrap().clone())
                .unwrap_or_default(),
        }
    }

    /// Records `source` with `tracks` from now on, or nothing if `source` is `None`. If either
    /// changed, what was buffered is dropped and recording starts over.
    pub fn set_capture(&self, source: Option<WindowInfo>, tracks: Vec<AudioSource>) {
        let mut state = self.shared.state.lock().unwrap();
        if state.source == source && state.tracks == tracks {
            return;
        }
        state.source = source;
        state.tracks = tracks;
        state.last_error = None;
        // The old run's buffer is being dropped. Until the new run starts, there's nothing to
        // save: saving the old run's would label it as the new source.
        state.run = None;
        self.shared.restart.store(true, Ordering::Relaxed);
    }

    /// The packets a clip saved now holds.
    fn snapshot(&self) -> Result<Snapshot, String> {
        let state = self.shared.state.lock().unwrap();
        let Some(window) = state.source.as_ref() else {
            return Err("Pick a window to record first.".into());
        };
        let run = state.run.as_ref().ok_or_else(|| nothing_recorded(window))?;
        let video = run.video.lock().unwrap().last(self.shared.config.window);
        if video.is_empty() {
            return Err(nothing_recorded(window));
        }
        // Copies pointers to the packets, not the packets: quick, so recording isn't held up.
        let audio = run
            .audio
            .lock()
            .unwrap()
            .iter()
            .map(|b| b.last(self.shared.config.window + AUDIO_EXTRA))
            .collect();
        Ok(Snapshot {
            video,
            audio,
            audio_configs: run.audio_configs.clone(),
            size: run.size,
            tracks: run.tracks.clone(),
        })
    }

    /// Writes the buffers to `out` (an .mp4): up to the window, or since recording started if
    /// that's less.
    pub fn save_clip(&self, out: &Path) -> Result<(), String> {
        let snapshot = self.snapshot()?;
        if let Some(parent) = out.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let config = &self.shared.config;
        fs::create_dir_all(&config.work_dir).map_err(|e| e.to_string())?;
        let n = self.shared.saves.fetch_add(1, Ordering::Relaxed);
        let tracks_file = config.work_dir.join(format!("clip{n}.mp4"));
        let result = self.save_from(&snapshot, &tracks_file, out);
        let _ = fs::remove_file(&tracks_file);
        if result.is_err() {
            // A broken file left behind would look like a clip, and take the name of the next
            // save.
            let _ = fs::remove_file(out);
        }
        result
    }

    fn save_from(&self, snapshot: &Snapshot, tracks_file: &Path, out: &Path) -> Result<(), String> {
        let writing = Instant::now();
        let mut file = BufWriter::new(fs::File::create(tracks_file).map_err(|e| e.to_string())?);
        write_mp4(
            &mut file,
            &VideoTrack {
                size: snapshot.size,
                frames: &snapshot.video,
                last_duration: Duration::from_secs(1) / self.shared.config.framerate.max(1),
            },
            &snapshot
                .tracks
                .iter()
                .zip(&snapshot.audio_configs)
                .zip(&snapshot.audio)
                .map(|((source, config), packets)| AudioTrack {
                    title: source.title(),
                    config,
                    packets,
                })
                .collect::<Vec<_>>(),
        )
        .and_then(|()| file.into_inner().map_err(|e| e.into_error()).map(drop))
        .map_err(|e| format!("couldn't write the clip: {e}"))?;
        let written_in = writing.elapsed();

        let ffmpeg = &self.shared.config.ffmpeg;
        let Some(measure) = measure_args(tracks_file, &snapshot.tracks) else {
            // Nothing to mix: the tracks are the clip.
            fs::copy(tracks_file, out).map_err(|e| format!("couldn't save the clip: {e}"))?;
            return Ok(());
        };
        // How loud the mix is, to set its gain. Audio only, so it's quick.
        let measuring = Instant::now();
        let loudness = run_ffmpeg(ffmpeg, &measure)
            .ok()
            .and_then(|output| integrated_loudness(&String::from_utf8_lossy(&output.stderr)));
        let gain_db = mix_gain_db(loudness);
        let measured_in = measuring.elapsed();

        let mixing = Instant::now();
        let mut args = save_args(tracks_file, &snapshot.tracks, gain_db);
        args.push(out.display().to_string());
        let output = run_ffmpeg(ffmpeg, &args)?;
        tracing::debug!(
            ?loudness,
            gain_db,
            write_ms = written_in.as_millis() as u64,
            measure_ms = measured_in.as_millis() as u64,
            mix_ms = mixing.elapsed().as_millis() as u64,
            "saved clip"
        );
        if !output.status.success() || !out.exists() {
            return Err(format!(
                "ffmpeg couldn't save the clip: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
        Ok(())
    }

    /// Each track's recent peak, in the order of [`RecorderStatus::tracks`]: a sample magnitude
    /// from 0 to 1. Empty when not recording.
    pub fn levels(&self) -> Vec<f32> {
        let state = self.shared.state.lock().unwrap();
        state
            .run
            .as_ref()
            .map(|run| run.levels.lock().unwrap().clone())
            .unwrap_or_default()
    }

    pub fn stop(&self) {
        self.shared.stop.store(true, Ordering::Relaxed);
    }
}

impl Drop for Recorder {
    fn drop(&mut self) {
        self.stop();
    }
}

/// How loud a clip's mix is made: -16 LUFS, as for most streaming and social sites.
const MIX_TARGET_LUFS: f64 = -16.0;
/// The most a mix is turned up. Quiet clips stay quiet rather than having their noise floor
/// turned up to full loudness, and silent ones stay silent.
const MIX_MAX_GAIN_DB: f64 = 12.0;

/// The filter that adds up the tracks [`audio::mixed_tracks`] says to mix, or `None` if none do.
fn mix_filter(tracks: &[AudioSource]) -> Option<String> {
    let mixed = audio::mixed_tracks(tracks);
    if mixed.is_empty() {
        return None;
    }
    let inputs: String = mixed.iter().map(|i| format!("[0:a:{i}]")).collect();
    Some(format!("{inputs}amix=inputs={}:normalize=0", mixed.len()))
}

/// The arguments that measure the mix's integrated loudness (EBU R128), printed to stderr; `None`
/// if there's nothing to mix.
///
/// `-vn` drops the video as it's read: without it ffmpeg still processes it, which takes 4.5s
/// for two minutes of 4K rather than 0.2s.
fn measure_args(input: &Path, tracks: &[AudioSource]) -> Option<Vec<String>> {
    let mix = mix_filter(tracks)?;
    let mut args: Vec<String> = ["-hide_banner", "-nostdin", "-nostats", "-vn", "-i"]
        .map(String::from)
        .into();
    args.extend([
        input.display().to_string(),
        "-filter_complex".into(),
        format!("{mix},ebur128=framelog=quiet"),
        "-f".into(),
        "null".into(),
        "-".into(),
    ]);
    Some(args)
}

/// The integrated loudness from ebur128's summary (`I: -23.4 LUFS`).
fn integrated_loudness(log: &str) -> Option<f64> {
    log.lines().rev().find_map(|line| {
        line.trim()
            .strip_prefix("I:")?
            .trim()
            .strip_suffix("LUFS")?
            .trim()
            .parse()
            .ok()
    })
}

/// The gain that brings a mix measured at `loudness` to the target, at most
/// [`MIX_MAX_GAIN_DB`]. Unmeasured, it's left as it is.
fn mix_gain_db(loudness: Option<f64>) -> f64 {
    loudness.map_or(0.0, |l| (MIX_TARGET_LUFS - l).min(MIX_MAX_GAIN_DB))
}

/// The arguments (before the output path) that add the mix to `input`, the clip as written from
/// the buffers.
///
/// Video and the tracks are copied as they are. The mix comes first, as the default track, as
/// most players (and sites) only play the first: [`mix_filter`]'s tracks added together, turned
/// up or down by `gain_db` and limited to -1 dBFS peaks. That's encoded, which is quick for a
/// couple of minutes of audio.
fn save_args(input: &Path, tracks: &[AudioSource], gain_db: f64) -> Vec<String> {
    let mut args: Vec<String> = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-i"]
        .map(String::from)
        .into();
    args.push(input.display().to_string());
    if let Some(mix) = mix_filter(tracks) {
        args.extend([
            "-filter_complex".into(),
            // The limiter's lookahead is compensated for, so the mix stays in step with the
            // video; level=0 stops it turning everything up to the limit.
            format!("{mix},volume={gain_db:.2}dB,alimiter=limit=0.891:level=0:latency=1[mix]"),
        ]);
        args.extend(
            [
                "-map",
                "0:v",
                "-map",
                "[mix]",
                "-map",
                "0:a",
                "-c",
                "copy",
                "-c:a:0",
                "aac",
                "-b:a:0",
                "192k",
                "-disposition:a:0",
                "default",
            ]
            .map(String::from),
        );
    } else {
        args.extend(["-map", "0", "-c", "copy"].map(String::from));
    }
    let titles = mix_filter(tracks)
        .map(|_| "Mix")
        .into_iter()
        .chain(tracks.iter().map(AudioSource::title));
    for (i, title) in titles.enumerate() {
        // MP4 keeps a track's title as its name; editors and players (VLC, Premiere) show the
        // handler name instead, so it's both.
        for tag in ["title", "handler_name"] {
            args.push(format!("-metadata:s:a:{i}"));
            args.push(format!("{tag}={title}"));
        }
        if i > 0 {
            args.push(format!("-disposition:a:{i}"));
            args.push("0".into());
        }
    }
    args.extend(["-movflags", "+faststart"].map(String::from));
    args
}

fn supervise(shared: &Arc<Shared>) {
    while !shared.stop.load(Ordering::Relaxed) {
        shared.restart.store(false, Ordering::Relaxed);
        let (source, tracks) = {
            let state = shared.state.lock().unwrap();
            (state.source.clone(), state.tracks.clone())
        };
        let Some(window) = source else {
            // Nothing to record until set_capture() picks a window.
            while !shared.interrupted() {
                thread::sleep(Duration::from_millis(50));
            }
            continue;
        };

        let result = if window_exists(window.hwnd) {
            run_once(shared, &window, &tracks)
        } else {
            Err(format!("\"{}\" was closed", window.title))
        };
        shared.state.lock().unwrap().run = None;

        if let Err(e) = result {
            tracing::error!(error = %e, "recording stopped");
            let mut state = shared.state.lock().unwrap();
            // Asked for something else since this run started: its error is about a capture
            // nobody wants anymore, and the next run starts right away.
            if state.source.as_ref() != Some(&window) || state.tracks != tracks {
                continue;
            }
            // A window that's gone won't come back: record nothing until another's picked.
            if !window_exists(window.hwnd) {
                state.last_error = Some(format!(
                    "\"{}\" was closed, so recording stopped. Pick a window to record.",
                    window.title
                ));
                state.source = None;
                state.tracks.clear();
                continue;
            }
            state.last_error = Some(e);
            drop(state);
            // Waits before trying again, but not if asked for something else meanwhile.
            let until = Instant::now() + RETRY_AFTER;
            while Instant::now() < until && !shared.interrupted() {
                thread::sleep(Duration::from_millis(50));
            }
        }
    }
}

/// Adds encoded frames to the buffer.
fn keep(frames: Vec<EncodedFrame>, buffer: &Mutex<ReplayBuffer>) {
    if frames.is_empty() {
        return;
    }
    let mut buffer = buffer.lock().unwrap();
    for frame in frames {
        buffer.push(Packet {
            pts: frame.pts,
            keyframe: frame.keyframe,
            data: Arc::from(frame.data),
        });
    }
}

/// Records until asked to stop or something fails: video on this thread, audio on its own.
fn run_once(
    shared: &Arc<Shared>,
    window: &WindowInfo,
    tracks: &[AudioSource],
) -> Result<(), String> {
    let config = &shared.config;
    let fps = config.framerate.max(1);
    let gpu = d3d::device_for_window(window.hwnd)?;
    let capture = WindowCapture::start(&gpu, window.hwnd, fps)?;
    let input = capture.size();
    // The window's client area, without its title bar and borders, fixed for the run: a resize
    // is scaled to fit.
    let area = client_area(window.hwnd)
        .map(|a| {
            (
                (a.right - a.left).max(0) as u32,
                (a.bottom - a.top).max(0) as u32,
            )
        })
        .unwrap_or(input);
    let size = output_size(area.0, area.1);
    let converter = Converter::new(&gpu, size, input)?;
    let encoder = MfEncoder::new(
        &gpu,
        EncoderConfig {
            size,
            fps,
            bitrate: config.video_bitrate,
            keyframe_interval: KEYFRAME_INTERVAL,
        },
    )?;

    let video = Arc::new(Mutex::new(ReplayBuffer::new(config.window)));
    let audio_buffers = Arc::new(Mutex::new(
        tracks
            .iter()
            .map(|_| ReplayBuffer::new(config.window + AUDIO_EXTRA))
            .collect::<Vec<_>>(),
    ));
    let mut sink = AacSink::new(audio_buffers.clone())?;
    let audio_configs = sink.specific_configs();
    let (levels, track_states) = (Levels::default(), TrackStates::default());
    let audio_stop = Arc::new(AtomicBool::new(false));
    let audio = if tracks.is_empty() {
        None
    } else {
        let (stop, tracks) = (audio_stop.clone(), tracks.to_vec());
        let (levels, states) = (levels.clone(), track_states.clone());
        let thread = thread::Builder::new()
            .name("audio".into())
            .spawn(move || {
                audio::capture(&tracks, &mut sink, stop, levels, states)
                    .and_then(|()| sink.finish())
            })
            .map_err(|e| format!("couldn't start audio capture: {e}"))?;
        Some(thread)
    };

    tracing::info!(
        ?window,
        ?tracks,
        adapter = gpu.adapter,
        encoder = encoder.name(),
        ?size,
        "recording"
    );
    {
        let mut state = shared.state.lock().unwrap();
        // Only if this run is still what's wanted. set_capture changes the window and clears
        // `run` under this lock, so a switch while this run was starting can't leave this run's
        // buffers saveable under the new window's name. (The video loop then ends this run.)
        if state.source.as_ref() == Some(window) && state.tracks == tracks {
            state.run = Some(Run {
                video: video.clone(),
                audio: audio_buffers,
                audio_configs,
                size,
                levels,
                track_states,
                tracks: tracks.to_vec(),
            });
            state.last_error = None;
        }
    }

    let mut recording = VideoRun {
        gpu,
        window: window.hwnd,
        fps,
        capture,
        converter,
        encoder,
        buffer: video,
    };
    let audio_done = || audio.as_ref().is_some_and(|a| a.is_finished());
    let video_result = recording.record(shared, audio_done);
    // What's in flight goes into the buffer too, for a save that's still to come.
    match recording.encoder.finish() {
        Ok(frames) => keep(frames, &recording.buffer),
        Err(e) => tracing::warn!("couldn't keep the last frames still in the encoder: {e}"),
    }

    audio_stop.store(true, Ordering::Relaxed);
    let audio_result = audio.map_or(Ok(()), |audio| {
        audio.join().unwrap_or(Err("audio capture panicked".into()))
    });
    if shared.interrupted() {
        return Ok(());
    }
    video_result?;
    audio_result.map_err(|e| format!("audio stopped: {e}"))
}

/// One run's video: capture to the buffer.
struct VideoRun {
    gpu: d3d::Gpu,
    window: u64,
    fps: u32,
    capture: WindowCapture,
    converter: Converter,
    encoder: MfEncoder,
    buffer: Arc<Mutex<ReplayBuffer>>,
}

impl VideoRun {
    /// Records until asked to stop, the audio ends (`audio_done`), the window closes, or
    /// something fails.
    fn record(&mut self, shared: &Shared, audio_done: impl Fn() -> bool) -> Result<(), String> {
        let mut pacer = Pacer::new(self.fps, Timestamp::now());
        let mut last = None;
        while !shared.interrupted() && !audio_done() {
            if self.capture.closed() {
                return Err("the window was closed".into());
            }
            self.capture.wait(Some(pacer.deadline()))?;
            if let Some(frame) = self.capture.take_frame()?
                && let Some(at) = pacer.frame(frame.pts)
            {
                let texture = self.converter.convert(&frame.texture, frame.area)?;
                keep(self.encoder.encode(&texture, at)?, &self.buffer);
                last = Some(texture);
            }
            let now = Timestamp::now();
            let minimized = window_minimized(self.window);
            if let Some((fill, at)) = pacer.fill(now, minimized) {
                let texture = match (fill, &last) {
                    (Fill::Repeat, Some(texture)) => texture.clone(),
                    // A stand-in until the "not in focus" card is drawn.
                    _ => self.converter.blank(),
                };
                keep(self.encoder.encode(&texture, at)?, &self.buffer);
            }
            if pacer.stalled(now, minimized) {
                // Capture can stop for good (a display mode change can do that): start it again,
                // keeping the buffer and the encoder.
                tracing::warn!(
                    window = self.window,
                    "no frames for a while; capturing again"
                );
                // If it can't start yet, keep the old capture (and the buffer) and try again after
                // the next, longer wait.
                match WindowCapture::start(&self.gpu, self.window, self.fps) {
                    Ok(capture) => self.capture = capture,
                    Err(e) => {
                        tracing::warn!(window = self.window, "couldn't capture again yet: {e}")
                    }
                }
                pacer.restarted(now);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(tracks: &[AudioSource], gain_db: f64) -> String {
        save_args(Path::new("clip0.mp4"), tracks, gain_db).join(" ")
    }

    #[test]
    fn copies_the_clip_as_it_is_without_tracks_to_mix() {
        let save = args(&[], 0.0);
        assert!(save.contains("-i clip0.mp4 -map 0 -c copy"), "{save}");
        assert!(measure_args(Path::new("clip0.mp4"), &[]).is_none());
    }

    #[test]
    fn mixes_the_app_and_mic_when_theres_no_desktop() {
        let tracks = [
            AudioSource::App {
                pid: 1,
                name: "VALORANT".into(),
            },
            AudioSource::Microphone { device: None },
        ];
        let save = args(&tracks, 0.0);
        assert!(save.contains("[0:a:0][0:a:1]amix=inputs=2"), "{save}");
        assert!(save.contains("-metadata:s:a:1 title=VALORANT"), "{save}");
        let measure = measure_args(Path::new("clip0.mp4"), &tracks)
            .unwrap()
            .join(" ");
        assert!(measure.contains("-vn -i clip0.mp4"), "{measure}");
        assert!(
            measure.contains("amix=inputs=2:normalize=0,ebur128"),
            "{measure}"
        );
    }

    #[test]
    fn mixes_desktop_and_mic_but_not_apps() {
        let tracks = [
            AudioSource::Desktop,
            AudioSource::App {
                pid: 1,
                name: "VALORANT".into(),
            },
            AudioSource::Microphone { device: None },
        ];
        let save = args(&tracks, 3.5);
        assert!(save.contains("[0:a:0][0:a:2]amix=inputs=2"), "{save}");
        assert!(save.contains("volume=3.50dB"), "{save}");
        assert!(save.contains("-map [mix] -map 0:a"), "{save}");
        // The mix is a:0; the tracks follow it, titled.
        assert!(save.contains("-metadata:s:a:0 title=Mix"), "{save}");
        assert!(save.contains("-metadata:s:a:0 handler_name=Mix"), "{save}");
        assert!(save.contains("-metadata:s:a:1 title=Desktop"), "{save}");
        assert!(save.contains("-metadata:s:a:2 title=VALORANT"), "{save}");
        assert!(save.contains("-metadata:s:a:3 title=Microphone"), "{save}");
        assert!(save.contains("-disposition:a:3 0"), "{save}");
    }

    #[test]
    fn reads_integrated_loudness_from_the_summary() {
        let log = "[Parsed_ebur128_1 @ 0] Summary:\n\n  Integrated loudness:\n    I:         -23.4 LUFS\n    Threshold: -33.6 LUFS\n";
        assert_eq!(integrated_loudness(log), Some(-23.4));
        assert_eq!(integrated_loudness("nothing here"), None);
    }

    #[test]
    fn turns_quiet_mixes_up_only_so_far() {
        assert_eq!(mix_gain_db(Some(-23.0)), 7.0);
        assert_eq!(mix_gain_db(Some(-10.0)), -6.0);
        // Silence measures -70 LUFS; it isn't turned up to full loudness.
        assert_eq!(mix_gain_db(Some(-70.0)), MIX_MAX_GAIN_DB);
        assert_eq!(mix_gain_db(None), 0.0);
    }
}
