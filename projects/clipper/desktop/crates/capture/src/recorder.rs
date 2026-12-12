//! The replay buffer: one window's or the desktop's video and an audio track per source, captured
//! and encoded inside Clipper and kept in memory, encoded, for the last `window` of time.
//!
//! Video: Windows.Graphics.Capture frames, paced ([`crate::video::pacer`]), converted and
//! H.264-encoded on the GPU ([`crate::video`]). Audio: each source captured ([`crate::audio`]) and
//! AAC-encoded ([`crate::audio_encode`]). Every stream is kept in its own [`ReplayBuffer`], on the
//! one capture clock, and the tracks the mix has are kept raw in one more ([`crate::mix`]). Saving
//! a clip makes the Mix from that (with "Normalize volume" on, the sources balanced against each
//! other first, the microphone a little on top: see [`Recorder::set_normalize_sources`]; with
//! "Voice isolation" on, the microphone's background noise taken out before that: see
//! [`Recorder::set_voice_isolation`]) and writes everything out as an MP4 ([`crate::mux`]), the
//! Mix first.
//!
//! Nothing is recorded until a window (or the desktop) is picked, or after the window closes. The
//! desktop is the primary monitor: if that changes (another monitor is made primary, or its
//! resolution changes), recording starts over on it. A window that's minimized
//! or stops drawing doesn't stop the recording: the video carries on (the last frame repeated,
//! or a "not in focus" card while minimized), so the buffer keeps everything before and after. The
//! same goes for a capture that stops (it's started again) and a GPU that's reset (the video is
//! started again on a new device). Changing the source, tracks or resolution starts over with
//! empty buffers; so does an error, after a pause. Changing how far back a clip goes doesn't:
//! the buffers are resized where they are (see [`Recorder::set_window`]).

use std::fs;
use std::io::BufWriter;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::audio::{self, AudioSource, Levels, TrackState, TrackStates};
use crate::audio_encode::AacSink;
use crate::buffer::{Packet, ReplayBuffer};
use crate::d3d;
use crate::mix;
use crate::mux::{self, AudioTrack, VideoTrack, write_mp4};
use crate::source::{CaptureSource, Monitor, primary_monitor};
use crate::time::Timestamp;
use crate::video::capture::Capture;
use crate::video::convert::{Converter, output_size};
use crate::video::encode::{EncodedFrame, EncoderConfig, MfEncoder, VideoEncoder};
use crate::video::pacer::{Fill, Pacer, VideoState};
use crate::voice;
use crate::window_list::{WindowInfo, client_area, window_exists, window_minimized};
use windows::Win32::Graphics::Direct3D11::ID3D11Texture2D;

/// Audio is kept this much longer than video, so it still covers the start of a clip that begins
/// at a keyframe up to a second before the window.
const AUDIO_EXTRA: Duration = Duration::from_secs(2);
/// How long after an error the next run starts.
const RETRY_AFTER: Duration = Duration::from_secs(2);
/// The most capture time between keyframes: a clip starts at most this much before the time
/// asked for.
const KEYFRAME_INTERVAL: Duration = Duration::from_secs(1);
/// After the GPU is reset, how many times the video is started again, this long apart, before
/// the run gives up.
const RECOVER_TRIES: u32 = 10;
const RECOVER_AFTER: Duration = Duration::from_secs(1);
/// The video gets [`RecorderConfig::video_bitrate`] at this many pixels and more, and less, by
/// pixel count, below it (1440p).
const FULL_BITRATE_PIXELS: u64 = 2560 * 1440;
/// How often a desktop run checks whether the primary monitor changed.
const MONITOR_CHECK: Duration = Duration::from_millis(500);
/// The least bitrate a smaller video is given, so a small window still looks clean in motion.
const MIN_VIDEO_BITRATE: u32 = 8_000_000;

#[derive(Clone, Debug)]
pub struct RecorderConfig {
    /// How far back a clip can go, to start with (see [`Recorder::set_window`]).
    pub window: Duration,
    /// The highest frame rate recorded.
    pub framerate: u32,
    /// The video's bitrate, in bits a second, at 1440p and above. A smaller video gets less (see
    /// [`video_bitrate`]).
    pub video_bitrate: u32,
    /// Whether the Mix makes its sources about as loud as each other, to start with (see
    /// [`Recorder::set_normalize_sources`]).
    pub normalize_sources: bool,
    /// How hard the Mix takes the background noise out of the microphone, to start with (see
    /// [`Recorder::set_voice_isolation`]).
    pub voice_isolation: Option<voice::Strength>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecorderStatus {
    pub recording: bool,
    /// What's recorded: a window, wherever it is and whatever covers it, or the desktop; `None`
    /// until one's picked.
    pub source: Option<CaptureSource>,
    pub tracks: Vec<AudioSource>,
    /// How much a clip saved now would hold.
    pub buffered_seconds: f64,
    pub last_error: Option<String>,
    /// Each track's state, in the order of `tracks`: whether it's captured, and if not, why
    /// (Discord isn't running, the microphone isn't connected). Empty when not recording.
    pub track_states: Vec<TrackState>,
    /// What the video shows: the window, the "not in focus" card while it's minimized, or its
    /// last frame while it sends nothing new. `None` when not recording.
    pub video_state: Option<VideoState>,
}

/// What a run has recorded, and how to write it out. Saves hold on to the buffers, so a run
/// ending partway through a save doesn't take them away.
struct Run {
    video: Arc<Mutex<ReplayBuffer>>,
    /// One per track, in the order of `tracks`.
    audio: Arc<Mutex<Vec<ReplayBuffer>>>,
    /// The tracks the mix has, raw and side by side; `None` without audio tracks.
    mix: Option<Arc<Mutex<ReplayBuffer>>>,
    /// How many tracks the mix has.
    mixed_sources: usize,
    /// Each track's AAC configuration, for the MP4.
    audio_configs: Vec<Vec<u8>>,
    size: (u32, u32),
    /// This run's levels and track states. Each run has its own, read through the current run,
    /// so a run that's stopping can't show its values against the next run's tracks.
    levels: Levels,
    track_states: TrackStates,
    tracks: Vec<AudioSource>,
    video_state: Arc<Mutex<VideoState>>,
}

/// The bitrate to encode a `size` video at: `full` at [`FULL_BITRATE_PIXELS`] and more, else as
/// much less as it has fewer pixels, but no less than [`MIN_VIDEO_BITRATE`].
fn video_bitrate(size: (u32, u32), full: u32) -> u32 {
    let pixels = u64::from(size.0) * u64::from(size.1);
    if pixels >= FULL_BITRATE_PIXELS {
        return full;
    }
    let scaled = (u64::from(full) * pixels / FULL_BITRATE_PIXELS) as u32;
    scaled.max(MIN_VIDEO_BITRATE).min(full)
}

#[derive(Default)]
struct State {
    /// How far back a clip goes.
    window: Duration,
    /// Whether the Mix makes its sources about as loud as each other.
    normalize_sources: bool,
    /// How hard the Mix takes the background noise out of the microphone; `None` not at all.
    voice_isolation: Option<voice::Strength>,
    source: Option<CaptureSource>,
    tracks: Vec<AudioSource>,
    /// The tallest the video's recorded at, scaled down from the window's size; `None` for the
    /// window's own size.
    max_height: Option<u32>,
    run: Option<Run>,
    last_error: Option<String>,
}

impl Run {
    /// Keeps `window` of video in the run's buffers, and a little more audio.
    fn set_window(&self, window: Duration) {
        self.video.lock().unwrap().set_window(window);
        for buffer in self.audio.lock().unwrap().iter_mut() {
            buffer.set_window(window + AUDIO_EXTRA);
        }
        if let Some(mix) = &self.mix {
            mix.lock().unwrap().set_window(window + AUDIO_EXTRA);
        }
    }
}

impl State {
    /// Whether a run of `source` with `tracks` at `max_height` is still what's wanted.
    fn wants(
        &self,
        source: &CaptureSource,
        tracks: &[AudioSource],
        max_height: Option<u32>,
    ) -> bool {
        self.source.as_ref() == Some(source)
            && self.tracks == tracks
            && self.max_height == max_height
    }
}

struct Shared {
    config: RecorderConfig,
    state: Mutex<State>,
    /// Set by stop(): the supervisor ends.
    stop: AtomicBool,
    /// Set by set_capture(): the current run ends and the next starts right away.
    restart: AtomicBool,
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

/// Which of the Mix's sources (in [`audio::mixed_tracks`] order) are voices: the microphone.
fn mixed_voices(tracks: &[AudioSource]) -> Vec<bool> {
    audio::mixed_tracks(tracks)
        .into_iter()
        .map(|i| matches!(tracks[i], AudioSource::Microphone { .. }))
        .collect()
}

/// A clip's audio tracks, in the MP4's order: the Mix, then each source's own track as it was
/// encoded while recording. The Mix is the only one a save changes.
fn audio_tracks<'a>(snapshot: &'a Snapshot, mix: Option<&'a mix::Mix>) -> Vec<AudioTrack<'a>> {
    mix.map(|mix| AudioTrack {
        title: "Mix",
        config: &mix.config,
        packets: &mix.packets,
    })
    .into_iter()
    .chain(
        snapshot
            .tracks
            .iter()
            .zip(&snapshot.audio_configs)
            .zip(&snapshot.audio)
            .map(|((source, config), packets)| AudioTrack {
                title: source.title(),
                config,
                packets,
            }),
    )
    .collect()
}

/// Why there's nothing to save from `source` yet.
fn nothing_recorded(source: &CaptureSource) -> String {
    format!(
        "Nothing recorded yet from \"{}\". Recording starts over when you switch what's recorded.",
        source.title()
    )
}

/// What a save takes from a run: the packets for the clip, and how to write them.
struct Snapshot {
    video: Vec<Packet>,
    audio: Vec<Vec<Packet>>,
    audio_configs: Vec<Vec<u8>>,
    mix: Option<Vec<Packet>>,
    mixed_sources: usize,
    normalize_sources: bool,
    voice_isolation: Option<voice::Strength>,
    size: (u32, u32),
    tracks: Vec<AudioSource>,
}

impl Recorder {
    /// Starts recording `source` with an audio track per entry in `tracks`, at most `max_height`
    /// tall (see [`Recorder::set_capture`]); with no source, waits for one.
    pub fn start(
        config: RecorderConfig,
        source: Option<CaptureSource>,
        tracks: Vec<AudioSource>,
        max_height: Option<u32>,
    ) -> Self {
        if config.voice_isolation.is_some() {
            voice::warm_up();
        }
        let shared = Arc::new(Shared {
            state: Mutex::new(State {
                window: config.window,
                normalize_sources: config.normalize_sources,
                voice_isolation: config.voice_isolation,
                source,
                tracks,
                max_height,
                ..State::default()
            }),
            config,
            stop: AtomicBool::new(false),
            restart: AtomicBool::new(false),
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
                    .min(state.window)
                    .as_secs_f64()
            }),
            last_error: state.last_error.clone(),
            track_states: state
                .run
                .as_ref()
                .map(|run| run.track_states.lock().unwrap().clone())
                .unwrap_or_default(),
            video_state: state
                .run
                .as_ref()
                .map(|run| *run.video_state.lock().unwrap()),
        }
    }

    /// Records `source` with `tracks` from now on, or nothing if `source` is `None`, its video
    /// scaled down to no taller than `max_height` (`None` keeps the window's size). If anything
    /// changed, what was buffered is dropped and recording starts over: a video has one size.
    pub fn set_capture(
        &self,
        source: Option<CaptureSource>,
        tracks: Vec<AudioSource>,
        max_height: Option<u32>,
    ) {
        let mut state = self.shared.state.lock().unwrap();
        if state.source == source && state.tracks == tracks && state.max_height == max_height {
            return;
        }
        state.source = source;
        state.tracks = tracks;
        state.max_height = max_height;
        state.last_error = None;
        // The old run's buffer is being dropped. Until the new run starts, there's nothing to
        // save: saving the old run's would label it as the new source.
        state.run = None;
        self.shared.restart.store(true, Ordering::Relaxed);
    }

    /// How far back a clip goes from now on. Applies to what's being recorded, without starting
    /// over: a shorter window drops what's older right away; a longer one fills as it records.
    pub fn set_window(&self, window: Duration) {
        let mut state = self.shared.state.lock().unwrap();
        if state.window == window {
            return;
        }
        state.window = window;
        if let Some(run) = &state.run {
            run.set_window(window);
        }
    }

    /// Whether clips saved from now on have a Mix whose sources are balanced against each other
    /// before they're added, the microphone a little on top (by EBU R128 loudness, over the clip:
    /// see [`crate::mix`]).
    /// Applies to what's already recorded: the Mix is made when a clip is saved.
    pub fn set_normalize_sources(&self, on: bool) {
        self.shared.state.lock().unwrap().normalize_sources = on;
    }

    /// How hard clips saved from now on have the microphone's background noise taken out of
    /// their Mix (see [`crate::voice`]), or `None` for not at all.
    /// Applies to what's already recorded: the Mix is made when a clip is saved. Turning it on
    /// loads the model in the background, so the next save doesn't wait for it.
    pub fn set_voice_isolation(&self, strength: Option<voice::Strength>) {
        if strength.is_some() {
            voice::warm_up();
        }
        self.shared.state.lock().unwrap().voice_isolation = strength;
    }

    /// How far back a clip goes.
    pub fn window(&self) -> Duration {
        self.shared.state.lock().unwrap().window
    }

    /// The packets a clip saved now holds: no more than the window.
    fn snapshot(&self) -> Result<Snapshot, String> {
        let state = self.shared.state.lock().unwrap();
        let Some(source) = state.source.as_ref() else {
            return Err("Pick something to record first.".into());
        };
        let run = state.run.as_ref().ok_or_else(|| nothing_recorded(source))?;
        let window = state.window;
        let video = run.video.lock().unwrap().last(window);
        if video.is_empty() {
            return Err(nothing_recorded(source));
        }
        // Copies pointers to the packets, not the packets: quick, so recording isn't held up.
        let audio = run
            .audio
            .lock()
            .unwrap()
            .iter()
            .map(|b| b.last(window + AUDIO_EXTRA))
            .collect();
        let mix = run
            .mix
            .as_ref()
            .map(|b| b.lock().unwrap().last(window + AUDIO_EXTRA));
        Ok(Snapshot {
            video,
            audio,
            audio_configs: run.audio_configs.clone(),
            mix,
            mixed_sources: run.mixed_sources,
            normalize_sources: state.normalize_sources,
            voice_isolation: state.voice_isolation,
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
        let result = self.write_clip(&snapshot, out);
        if result.is_err() {
            // A broken file left behind would look like a clip, and take the name of the next
            // save.
            let _ = fs::remove_file(out);
        }
        result
    }

    fn write_clip(&self, snapshot: &Snapshot, out: &Path) -> Result<(), String> {
        // Where the clip starts: its first frame, as the MP4 writer picks it.
        let start = mux::since_parameter_change(&snapshot.video)
            .first()
            .map(|f| f.pts)
            .ok_or("there's no video to save")?;
        let mixing = Instant::now();
        let mix = snapshot
            .mix
            .as_ref()
            .map(|chunks| {
                mix::make(
                    chunks,
                    snapshot.mixed_sources,
                    start,
                    snapshot.normalize_sources,
                    snapshot.voice_isolation,
                    &mixed_voices(&snapshot.tracks),
                )
            })
            .transpose()
            .map_err(|e| format!("couldn't make the mix: {e}"))?;
        let mixed_in = mixing.elapsed();

        let writing = Instant::now();
        let audio = audio_tracks(snapshot, mix.as_ref());
        let mut file = BufWriter::new(fs::File::create(out).map_err(|e| e.to_string())?);
        write_mp4(
            &mut file,
            &VideoTrack {
                size: snapshot.size,
                frames: &snapshot.video,
                last_duration: Duration::from_secs(1) / self.shared.config.framerate.max(1),
            },
            &audio,
        )
        .and_then(|()| file.into_inner().map_err(|e| e.into_error()).map(drop))
        .map_err(|e| format!("couldn't write the clip: {e}"))?;
        tracing::debug!(
            loudness = ?mix.as_ref().and_then(|m| m.loudness),
            gain_db = mix.as_ref().map(|m| m.gain_db),
            sources = ?mix.as_ref().map(|m| &m.sources),
            mix_ms = mixed_in.as_millis() as u64,
            write_ms = writing.elapsed().as_millis() as u64,
            "saved clip"
        );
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

fn supervise(shared: &Arc<Shared>) {
    while !shared.stop.load(Ordering::Relaxed) {
        shared.restart.store(false, Ordering::Relaxed);
        let (source, tracks, max_height) = {
            let state = shared.state.lock().unwrap();
            (state.source.clone(), state.tracks.clone(), state.max_height)
        };
        let Some(source) = source else {
            // Nothing to record until set_capture() picks something.
            while !shared.interrupted() {
                thread::sleep(Duration::from_millis(50));
            }
            continue;
        };

        let result = match &source {
            CaptureSource::Window(window) if !window_exists(window) => {
                Err(format!("\"{}\" was closed", window.title))
            }
            _ => run_once(shared, &source, &tracks, max_height),
        };
        shared.state.lock().unwrap().run = None;

        if let Err(e) = result {
            tracing::error!(error = %e, "recording stopped");
            let mut state = shared.state.lock().unwrap();
            // Asked for something else since this run started: its error is about a capture
            // nobody wants anymore, and the next run starts right away.
            if !state.wants(&source, &tracks, max_height) {
                continue;
            }
            // A window that's gone won't come back: record nothing until another's picked.
            if let CaptureSource::Window(window) = &source
                && !window_exists(window)
            {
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

/// Records until asked to stop, something fails, or (for the desktop) the primary monitor
/// changes: video on this thread, audio on its own.
fn run_once(
    shared: &Arc<Shared>,
    source: &CaptureSource,
    tracks: &[AudioSource],
    max_height: Option<u32>,
) -> Result<(), String> {
    let config = &shared.config;
    let fps = config.framerate.max(1);
    let target = match source {
        CaptureSource::Window(window) => Target::Window(window.clone()),
        CaptureSource::Desktop => {
            Target::Desktop(primary_monitor().ok_or("there's no monitor to record")?)
        }
    };
    let gpu = target.device()?;
    let capture = target.capture(&gpu, fps)?;
    let input = capture.size();
    // A window's client area, without its title bar and borders, or all of the monitor, fixed
    // for the run (a resize is scaled to fit), scaled down to the resolution asked for.
    let area = match &target {
        Target::Window(window) => client_area(window.hwnd)
            .map(|a| {
                (
                    (a.right - a.left).max(0) as u32,
                    (a.bottom - a.top).max(0) as u32,
                )
            })
            .unwrap_or(input),
        Target::Desktop(_) => input,
    };
    let size = output_size(area.0, area.1, max_height);
    let converter = Converter::new(&gpu, size, input)?;
    let encoder_config = EncoderConfig {
        size,
        fps,
        bitrate: video_bitrate(size, config.video_bitrate),
        keyframe_interval: KEYFRAME_INTERVAL,
    };
    let encoder = MfEncoder::new(&gpu, encoder_config.clone())?;
    let video_state = Arc::new(Mutex::new(VideoState::Live));

    // The window as it is now: if it changes before this run is stored, it's applied then.
    let window = shared.state.lock().unwrap().window;
    let video = Arc::new(Mutex::new(ReplayBuffer::new(window)));
    let audio_buffers = Arc::new(Mutex::new(
        tracks
            .iter()
            .map(|_| ReplayBuffer::new(window + AUDIO_EXTRA))
            .collect::<Vec<_>>(),
    ));
    let mixed = audio::mixed_tracks(tracks);
    let mixed_sources = mixed.len();
    let mix =
        (!mixed.is_empty()).then(|| Arc::new(Mutex::new(ReplayBuffer::new(window + AUDIO_EXTRA))));
    let mut sink = AacSink::new(
        audio_buffers.clone(),
        mix.clone().map(|buffer| (mixed, buffer)),
    )?;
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
        source = ?target,
        ?tracks,
        adapter = gpu.adapter,
        encoder = encoder.name(),
        ?input,
        ?area,
        ?size,
        bitrate = encoder_config.bitrate,
        "recording"
    );
    {
        let mut state = shared.state.lock().unwrap();
        // Only if this run is still what's wanted. set_capture changes the source and clears
        // `run` under this lock, so a switch while this run was starting can't leave this run's
        // buffers saveable under the new source's name. (The video loop then ends this run.)
        if state.wants(source, tracks, max_height) {
            let run = Run {
                video: video.clone(),
                audio: audio_buffers,
                mix,
                mixed_sources,
                audio_configs,
                size,
                levels,
                track_states,
                tracks: tracks.to_vec(),
                video_state: video_state.clone(),
            };
            run.set_window(state.window);
            state.run = Some(run);
            state.last_error = None;
        }
    }

    let mut recording = VideoRun {
        gpu,
        target,
        display_changed: false,
        monitor_checked: Instant::now(),
        fps,
        encoder_config,
        capture,
        converter,
        encoder,
        buffer: video,
        state: video_state,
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

/// What a run captures: the window picked, or the primary monitor as it was when the run started.
#[derive(Debug)]
enum Target {
    Window(WindowInfo),
    Desktop(Monitor),
}

impl Target {
    /// A device on the GPU the target is shown by.
    fn device(&self) -> Result<d3d::Gpu, String> {
        match self {
            Self::Window(window) => d3d::device_for_window(window.hwnd),
            Self::Desktop(monitor) => d3d::device_for_monitor(monitor.handle),
        }
    }

    fn capture(&self, gpu: &d3d::Gpu, fps: u32) -> Result<Capture, String> {
        match self {
            Self::Window(window) => Capture::start_window(gpu, window.hwnd, fps),
            Self::Desktop(monitor) => Capture::start_monitor(gpu, monitor.handle, fps),
        }
    }

    /// Whether it's a minimized window, which Windows.Graphics.Capture sends no frames for.
    fn minimized(&self) -> bool {
        match self {
            Self::Window(window) => window_minimized(window.hwnd),
            Self::Desktop(_) => false,
        }
    }
}

/// One run's video: capture to the buffer.
struct VideoRun {
    gpu: d3d::Gpu,
    target: Target,
    /// Set when the desktop's run should end so the next records the primary monitor as it is
    /// now: it changed, or was disconnected.
    display_changed: bool,
    /// When the primary monitor was last compared with the desktop's.
    monitor_checked: Instant,
    fps: u32,
    encoder_config: EncoderConfig,
    capture: Capture,
    converter: Converter,
    encoder: MfEncoder,
    buffer: Arc<Mutex<ReplayBuffer>>,
    state: Arc<Mutex<VideoState>>,
}

impl VideoRun {
    /// Records until asked to stop, the audio ends (`audio_done`), the window closes, the
    /// primary monitor changes, or something fails.
    fn record(&mut self, shared: &Shared, audio_done: impl Fn() -> bool) -> Result<(), String> {
        let mut pacer = Pacer::new(self.fps, Timestamp::now());
        // The last frame converted, to repeat.
        let mut last = None;
        while !shared.interrupted() && !audio_done() && !self.display_changed {
            if let Err(e) = self.step(&mut pacer, &mut last) {
                if !self.device_lost() {
                    return Err(e);
                }
                // The GPU was reset (a driver update or crash, or a GPU switched off): everything
                // on it is gone, but the buffer isn't. Start the video again on a new device.
                tracing::warn!(source = ?self.target, error = %e, "the GPU was reset");
                *self.state.lock().unwrap() = VideoState::NoFrames;
                last = None;
                self.recover(shared, &audio_done)?;
                // A new capture: stalls are counted from now, and its first frame doesn't show
                // the window drawing.
                pacer.restarted(Timestamp::now());
            }
        }
        Ok(())
    }

    /// Waits for a frame or the next deadline, and encodes what's due.
    fn step(
        &mut self,
        pacer: &mut Pacer,
        last: &mut Option<ID3D11Texture2D>,
    ) -> Result<(), String> {
        match &self.target {
            // The capture's Closed event doesn't always come (a game's process exiting can take
            // its window without one), and capture would then go on repeating the last frame for
            // good.
            Target::Window(window) => {
                if self.capture.closed() || !window_exists(window) {
                    return Err("the window was closed".into());
                }
            }
            // A video has one size, and the monitor recorded is the primary one: a display mode
            // change (resolution or refresh rate, either of which can stop a capture), another
            // monitor made primary, or this one disconnected ends the run, and the next records
            // the primary monitor as it is now. Looked at twice a second, not every frame.
            Target::Desktop(monitor) => {
                if self.monitor_checked.elapsed() >= MONITOR_CHECK || self.capture.closed() {
                    self.monitor_checked = Instant::now();
                    if primary_monitor() != Some(*monitor) {
                        tracing::info!("the primary monitor changed; recording it again");
                        self.display_changed = true;
                        return Ok(());
                    }
                }
                // Closed with the monitor as it was: an error, so the next try waits a moment.
                if self.capture.closed() {
                    return Err("the desktop's capture was closed".into());
                }
            }
        }
        self.capture.wait(Some(pacer.deadline()))?;
        if let Some(frame) = self.capture.take_frame()?
            && let Some(at) = pacer.frame(frame.pts)
        {
            let texture = self.converter.convert(&frame.texture, frame.area)?;
            keep(self.encoder.encode(&texture, at)?, &self.buffer);
            *last = Some(texture);
        }
        let now = Timestamp::now();
        let minimized = self.target.minimized();
        if let Some((fill, at)) = pacer.fill(now, minimized) {
            let texture = match (fill, &*last) {
                (Fill::Repeat, Some(texture)) => Some(texture.clone()),
                // Nothing to repeat on this device yet: the GPU was reset, and the new capture's
                // first frame is on its way. The frame before the reset lasts until then.
                (Fill::Repeat, None) => None,
                (Fill::Card, _) => Some(self.converter.card()),
            };
            if let Some(texture) = texture {
                keep(self.encoder.encode(&texture, at)?, &self.buffer);
            }
        }
        let state = match (pacer.state(now, minimized), &self.target) {
            // A desktop that isn't changing sends no frames: it's still live, once it's sent one.
            (VideoState::NoFrames, Target::Desktop(_)) if last.is_some() => VideoState::Live,
            (state, _) => state,
        };
        *self.state.lock().unwrap() = state;
        // Not the desktop's: one that isn't changing sends no frames for as long as it stays
        // that way, and a display mode change, which can stop a capture, ends its run anyway.
        let is_desktop = matches!(self.target, Target::Desktop(_));
        if !is_desktop && pacer.stalled(now, minimized) {
            // Capture can stop for good (a display mode change can do that): start it again,
            // keeping the buffer and the encoder.
            tracing::warn!(source = ?self.target, "no frames for a while; capturing again");
            // If it can't start yet, keep the old capture (and the buffer) and try again after
            // the next, longer wait.
            match self.target.capture(&self.gpu, self.fps) {
                Ok(capture) => self.capture = capture,
                Err(e) => tracing::warn!(source = ?self.target, "couldn't capture again yet: {e}"),
            }
            pacer.restarted(now);
        }
        Ok(())
    }

    /// Whether the device was lost: nothing made on it works anymore.
    fn device_lost(&self) -> bool {
        unsafe { self.gpu.device.GetDeviceRemovedReason() }.is_err()
    }

    /// Starts the video again on a new device, after the old one was lost. A GPU being reset can
    /// take a few seconds to come back, so this tries for a while before giving up.
    fn recover(&mut self, shared: &Shared, audio_done: &impl Fn() -> bool) -> Result<(), String> {
        let mut tries = 0;
        loop {
            match self.restart_video() {
                Ok(()) => {
                    tracing::info!(adapter = self.gpu.adapter, "video started again");
                    return Ok(());
                }
                Err(e) if tries + 1 >= RECOVER_TRIES => {
                    return Err(format!(
                        "couldn't start the video again after the GPU was reset: {e}"
                    ));
                }
                Err(e) => tracing::warn!(error = %e, "couldn't start the video again yet"),
            }
            tries += 1;
            let until = Instant::now() + RECOVER_AFTER;
            while Instant::now() < until {
                if shared.interrupted() || audio_done() {
                    return Ok(());
                }
                thread::sleep(Duration::from_millis(50));
            }
        }
    }

    /// A new device, capture, converter and encoder, the same size and settings as before: the
    /// new encoder's first frame is a keyframe, so the buffer carries on from where it was.
    fn restart_video(&mut self) -> Result<(), String> {
        let gpu = self.target.device()?;
        let capture = self.target.capture(&gpu, self.fps)?;
        let converter = Converter::new(&gpu, self.converter.size(), capture.size())?;
        let encoder = MfEncoder::new(&gpu, self.encoder_config.clone())?;
        (self.gpu, self.capture, self.converter, self.encoder) = (gpu, capture, converter, encoder);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gives_smaller_videos_less_bitrate() {
        let full = 30_000_000;
        // 1440p and up: all of it.
        assert_eq!(video_bitrate((3840, 2160), full), full);
        assert_eq!(video_bitrate((2560, 1440), full), full);
        // 1080p: by pixel count.
        assert_eq!(video_bitrate((1920, 1080), full), 16_875_000);
        // 720p and down: the floor.
        assert_eq!(video_bitrate((1280, 720), full), MIN_VIDEO_BITRATE);
        assert_eq!(video_bitrate((2, 2), full), MIN_VIDEO_BITRATE);
        // A floor above what was asked for isn't used.
        assert_eq!(video_bitrate((1280, 720), 4_000_000), 4_000_000);
    }

    #[test]
    fn marks_the_microphone_as_the_mixs_voice() {
        let mic = AudioSource::Microphone { device: None };
        let discord = AudioSource::Program {
            name: "Discord".into(),
            exes: vec!["discord.exe".into()],
        };
        // With Desktop, apps aren't mixed (they're in it already): Desktop and the microphone.
        assert_eq!(
            mixed_voices(&[AudioSource::Desktop, discord.clone(), mic.clone()]),
            [false, true]
        );
        assert_eq!(mixed_voices(&[discord, mic]), [false, true]);
        assert!(mixed_voices(&[]).is_empty());
    }

    #[test]
    fn normalizing_changes_only_the_mix() {
        let origin = Timestamp(1_000_000_000);
        // Two sources, a loud game and a quiet microphone, three seconds of each, side by side as
        // the mix keeps them, in 10ms chunks.
        let raw: Vec<u8> = (0..3 * audio::SAMPLE_RATE)
            .flat_map(|i| {
                let t = i as f32 * std::f32::consts::TAU / audio::SAMPLE_RATE as f32;
                let (game, mic) = ((t * 1000.0).sin() * 0.5, (t * 1500.0).sin() * 0.005);
                [game, game, mic, mic].map(f32::to_le_bytes).concat()
            })
            .collect();
        let mix: Vec<Packet> = raw
            .chunks(480 * 2 * audio::BYTES_PER_FRAME)
            .enumerate()
            .map(|(i, chunk)| Packet {
                pts: audio::frame_time(origin, i * 480),
                keyframe: true,
                data: Arc::from(chunk),
            })
            .collect();
        // Each source's own track, as it was encoded (any bytes will do: they're passed through).
        let track = |seed: u8| -> Vec<Packet> {
            (0..10)
                .map(|i| Packet {
                    pts: audio::frame_time(origin, i * 1024),
                    keyframe: true,
                    data: Arc::from(vec![seed.wrapping_add(i as u8); 300]),
                })
                .collect()
        };
        let snapshot = |normalize_sources| Snapshot {
            video: Vec::new(),
            audio: vec![track(1), track(100)],
            audio_configs: vec![vec![0x11, 0x90], vec![0x11, 0x90]],
            mix: Some(mix.clone()),
            mixed_sources: 2,
            normalize_sources,
            voice_isolation: None,
            size: (2, 2),
            tracks: vec![
                AudioSource::App {
                    pid: 1,
                    name: "Game".into(),
                },
                AudioSource::Microphone { device: None },
            ],
        };
        let (plain, normalized) = (snapshot(false), snapshot(true));
        let made = |s: &Snapshot| {
            mix::make(
                s.mix.as_ref().unwrap(),
                s.mixed_sources,
                origin,
                s.normalize_sources,
                s.voice_isolation,
                &mixed_voices(&s.tracks),
            )
            .unwrap()
        };
        let (plain_mix, normalized_mix) = (made(&plain), made(&normalized));
        let bytes = |tracks: &[AudioTrack]| -> Vec<(String, Vec<u8>, Vec<Vec<u8>>)> {
            tracks
                .iter()
                .map(|t| {
                    (
                        t.title.to_string(),
                        t.config.to_vec(),
                        t.packets.iter().map(|p| p.data.to_vec()).collect(),
                    )
                })
                .collect()
        };
        let plain_tracks = bytes(&audio_tracks(&plain, Some(&plain_mix)));
        let normalized_tracks = bytes(&audio_tracks(&normalized, Some(&normalized_mix)));
        assert_eq!(plain_tracks[0].0, "Mix");
        // The Mix changes...
        assert_ne!(plain_tracks[0].2, normalized_tracks[0].2);
        assert!(plain_mix.sources.is_empty());
        assert!(normalized_mix.sources[1].gain_db > 15.0);
        // The microphone is the voice, put over the game.
        assert!(!normalized_mix.sources[0].voice && normalized_mix.sources[1].voice);
        // ...and the separate tracks are exactly what was recorded, either way.
        assert_eq!(plain_tracks[1..], normalized_tracks[1..]);
        let recorded = bytes(&audio_tracks(&plain, None));
        assert_eq!(plain_tracks[1..], recorded[..]);
        assert_eq!(
            recorded[1].2,
            track(100)
                .iter()
                .map(|p| p.data.to_vec())
                .collect::<Vec<_>>()
        );
    }
}
