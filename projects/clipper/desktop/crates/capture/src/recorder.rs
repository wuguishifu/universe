//! The MVP replay buffer: ffmpeg captures one window (Windows.Graphics.Capture), encodes it on
//! the GPU through Media Foundation, and muxes in the
//! audio tracks piped from Rust (one interleaved stream, split back into a track each), writing
//! 2s MPEG-TS segments to a temp folder. Frames stay on the GPU as D3D11 textures from capture
//! to encoder. Old segments are deleted; saving a clip joins the newest ones and adds a mix of
//! the tracks as the first audio track.
//!
//! Nothing is recorded until a window is picked, or after it closes.
//!
//! If ffmpeg exits, it's started again in a fresh folder, and clips come from the new run. So it
//! is when the video stops while ffmpeg keeps running (a minimized window sends nothing, and a
//! display mode change can leave Windows.Graphics.Capture sending nothing for good): segments are
//! only cut on video keyframes, so the one being written would otherwise fill up with audio
//! alone, past the window. Changing the window or tracks starts a new run too.

use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::audio::{self, AudioSource, Levels, TrackState, TrackStates};
use crate::process;
use crate::window_list::{WindowInfo, window_exists};

/// Each segment's length, and the most a clip can run past the time asked for.
const SEGMENT_SECONDS: u32 = 2;
/// Segments older than the window plus this are deleted.
const KEEP_EXTRA: Duration = Duration::from_secs(10);
const LIST_FILE: &str = "segments.csv";
/// A run that finishes no segment for this long has stopped getting video, and starts over. It's
/// several segments, with time for ffmpeg to open the source and encoder at the start of a run.
const STALL_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Clone, Debug)]
pub struct RecorderConfig {
    /// The ffmpeg executable.
    pub ffmpeg: PathBuf,
    /// Where segments are written; cleared on start.
    pub work_dir: PathBuf,
    /// How far back a clip can go.
    pub window: Duration,
    pub framerate: u32,
    pub video_bitrate: String,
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

/// A run's folder of segments, deleted when the last holder lets go of it: the run, once it's
/// over, or a save that was still reading its segments.
struct RunDir(PathBuf);

impl RunDir {
    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for RunDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct Run {
    dir: Arc<RunDir>,
    /// This run's levels and track states. Each run has its own, read through the current run,
    /// so a run that's stopping can't show its values against the next run's tracks.
    levels: Levels,
    track_states: TrackStates,
    /// The tracks this run's segments hold, in order.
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
    child: Mutex<Option<Child>>,
    /// Set by stop(): the supervisor ends.
    stop: AtomicBool,
    /// Set by set_capture(): the current run ends and the next starts right away.
    restart: AtomicBool,
}

impl Shared {
    fn kill_child(&self) {
        if let Some(mut child) = self.child.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    /// Whether the run ended because it was asked to, rather than failing.
    fn interrupted(&self) -> bool {
        self.stop.load(Ordering::Relaxed) || self.restart.load(Ordering::Relaxed)
    }
}

pub struct Recorder {
    shared: Arc<Shared>,
}

#[derive(Debug, Clone, PartialEq)]
struct Segment {
    name: String,
    start: f64,
    end: f64,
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

fn segment_name(index: usize) -> String {
    format!("seg{index:06}.ts")
}

fn segment_index(name: &str) -> Option<usize> {
    name.strip_prefix("seg")?.strip_suffix(".ts")?.parse().ok()
}

/// The segment ffmpeg is writing now: the one after the last finished one.
fn next_segment_name(finished: &[Segment]) -> String {
    segment_name(
        finished
            .last()
            .and_then(|s| segment_index(&s.name))
            .map_or(0, |i| i + 1),
    )
}

/// How much of the end of the segment list is read. ffmpeg adds a line (about 30 bytes) per
/// segment for as long as a run lasts, but only the last window's worth matters: this is over
/// an hour of 2s segments, far more than any window.
const LIST_TAIL_BYTES: u64 = 64 * 1024;

/// The most recent finished segments ffmpeg has listed, oldest first.
fn read_segments(dir: &Path) -> Vec<Segment> {
    use std::io::{Seek, SeekFrom};
    let Ok(mut file) = fs::File::open(dir.join(LIST_FILE)) else {
        return Vec::new();
    };
    let len = file.metadata().map_or(0, |m| m.len());
    let from_middle = len > LIST_TAIL_BYTES;
    if from_middle && file.seek(SeekFrom::Start(len - LIST_TAIL_BYTES)).is_err() {
        return Vec::new();
    }
    BufReader::new(file)
        .lines()
        // Starting partway through, the first line is probably cut off.
        .skip(usize::from(from_middle))
        .map_while(Result::ok)
        .filter_map(|line| {
            let mut parts = line.split(',');
            Some(Segment {
                name: parts.next()?.to_owned(),
                start: parts.next()?.parse().ok()?,
                end: parts.next()?.parse().ok()?,
            })
        })
        .collect()
}

/// The segment being written is only joined once it holds this much. Before that it may be empty
/// or hold only the start of its first keyframe, and as the first input ffmpeg can't read it.
const MIN_PARTIAL_BYTES: u64 = 1024 * 1024;

/// The segments to join for a clip of up to `window`: the newest finished ones that add up to
/// at least `window` (or all of them), then the one being written if it holds enough
/// (`partial_bytes`) to be worth reading.
fn pick_segments(finished: &[Segment], window: Duration, partial_bytes: u64) -> Vec<String> {
    let mut total = 0.0;
    let mut start = finished.len();
    while start > 0 && total < window.as_secs_f64() {
        start -= 1;
        total += finished[start].end - finished[start].start;
    }
    let mut names: Vec<String> = finished[start..].iter().map(|s| s.name.clone()).collect();
    if partial_bytes >= MIN_PARTIAL_BYTES {
        names.push(next_segment_name(finished));
    }
    names
}

/// How much a clip saved now would hold: the finished segments `pick_segments` would join, up to
/// `window`. (The segment being written isn't counted; it adds at most one segment's length.)
fn buffered_duration(finished: &[Segment], window: Duration) -> Duration {
    let picked = pick_segments(finished, window, 0);
    let seconds: f64 = finished
        .iter()
        .filter(|s| picked.contains(&s.name))
        .map(|s| s.end - s.start)
        .sum();
    Duration::from_secs_f64(seconds.max(0.0)).min(window)
}

/// Tells when a run has stopped finishing segments: when its video has stopped.
struct StallWatch {
    newest: Option<String>,
    since: Instant,
}

impl StallWatch {
    fn new(now: Instant) -> Self {
        Self {
            newest: None,
            since: now,
        }
    }

    /// Whether no new segment has been finished for [`STALL_TIMEOUT`], given the finished
    /// segments as of `now`.
    fn stalled(&mut self, finished: &[Segment], now: Instant) -> bool {
        let newest = finished.last().map(|s| &s.name);
        if newest != self.newest.as_ref() {
            self.newest = newest.cloned();
            self.since = now;
        }
        now.duration_since(self.since) >= STALL_TIMEOUT
    }
}

/// Why there's nothing to save from `window` yet.
fn nothing_recorded(window: &WindowInfo) -> String {
    format!(
        "Nothing recorded yet from \"{}\". Recording starts over when you switch windows, and a \
         window is only recorded while what it shows is changing.",
        window.title
    )
}

/// Why a run started over after [`StallWatch`] found its video had stopped.
fn stalled_error(window: &WindowInfo) -> String {
    format!(
        "\"{}\" stopped sending video (it may be minimized, or the display changed), so \
         recording started over.",
        window.title
    )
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
            child: Mutex::default(),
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
        let (mut status, run_dir) = {
            let state = self.shared.state.lock().unwrap();
            let status = RecorderStatus {
                recording: state.run.is_some(),
                source: state.source.clone(),
                tracks: state.tracks.clone(),
                buffered_seconds: 0.0,
                last_error: state.last_error.clone(),
                track_states: state
                    .run
                    .as_ref()
                    .map(|run| run.track_states.lock().unwrap().clone())
                    .unwrap_or_default(),
            };
            (status, state.run.as_ref().map(|run| run.dir.clone()))
        };
        // From what's actually recorded, read outside the lock: a window that stops sending
        // frames stops adding segments, so this stops growing too.
        if let Some(run_dir) = run_dir {
            status.buffered_seconds =
                buffered_duration(&read_segments(run_dir.path()), self.shared.config.window)
                    .as_secs_f64();
        }
        status
    }

    /// Records `source` with `tracks` from now on, or nothing if `source` is `None`. If either
    /// changed, what was buffered is dropped and recording starts over.
    pub fn set_capture(&self, source: Option<WindowInfo>, tracks: Vec<AudioSource>) {
        {
            let mut state = self.shared.state.lock().unwrap();
            if state.source == source && state.tracks == tracks {
                return;
            }
            state.source = source;
            state.tracks = tracks;
            state.last_error = None;
            // The old run's buffer is being dropped. Until the new run starts, there's nothing
            // to save: saving the old run's segments would label them as the new source.
            state.run = None;
        }
        self.shared.restart.store(true, Ordering::Relaxed);
        self.shared.kill_child();
    }

    /// Joins the newest segments into `out` (an .mp4): up to the window, or since recording
    /// started if that's less. Takes a second or two for a full window.
    pub fn save_clip(&self, out: &Path) -> Result<(), String> {
        // Holding the run's folder keeps its segments on disk until this save is done, even if
        // the run ends (a source switch, ffmpeg exiting) partway through.
        let (run_dir, window, tracks) = {
            let state = self.shared.state.lock().unwrap();
            let Some(window) = state.source.clone() else {
                return Err("Pick a window to record first.".into());
            };
            let run = state
                .run
                .as_ref()
                .ok_or_else(|| nothing_recorded(&window))?;
            (run.dir.clone(), window, run.tracks.clone())
        };
        let dir = run_dir.path();
        let finished = read_segments(dir);
        let partial_bytes =
            fs::metadata(dir.join(next_segment_name(&finished))).map_or(0, |m| m.len());
        let names: Vec<String> = pick_segments(&finished, self.shared.config.window, partial_bytes)
            .into_iter()
            .filter(|name| dir.join(name).exists())
            .collect();
        if names.is_empty() {
            return Err(nothing_recorded(&window));
        }
        if let Some(parent) = out.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }

        // How loud the mix is, to set its gain. Audio only, so it's quick.
        let measuring = Instant::now();
        let loudness = measure_args(&names, &tracks).and_then(|args| {
            let output = no_window(&mut Command::new(&self.shared.config.ffmpeg))
                .current_dir(dir)
                .args(args)
                .output()
                .ok()?;
            integrated_loudness(&String::from_utf8_lossy(&output.stderr))
        });
        let gain_db = mix_gain_db(loudness);
        let measured_in = measuring.elapsed();

        let saving = Instant::now();
        let output = no_window(&mut Command::new(&self.shared.config.ffmpeg))
            .current_dir(dir)
            .args(save_args(&names, &tracks, gain_db))
            .arg(out)
            .output()
            .map_err(|e| format!("couldn't run ffmpeg: {e}"))?;
        tracing::debug!(
            ?loudness,
            gain_db,
            measure_ms = measured_in.as_millis() as u64,
            save_ms = saving.elapsed().as_millis() as u64,
            "saved clip"
        );
        if !output.status.success() || !out.exists() {
            // ffmpeg may have written part of it (e.g. before the disk filled up). A broken file
            // left behind would look like a clip, and take the name of the next save.
            let _ = fs::remove_file(out);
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
        self.shared.kill_child();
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

fn concat_input(segments: &[String]) -> [String; 2] {
    ["-i".into(), format!("concat:{}", segments.join("|"))]
}

/// The arguments that measure the mix's integrated loudness (EBU R128), printed to stderr.
///
/// `-vn` drops the video as it's read: without it ffmpeg still processes it, which takes 4.5s
/// for two minutes of 4K rather than 0.2s.
fn measure_args(segments: &[String], tracks: &[AudioSource]) -> Option<Vec<String>> {
    let mix = mix_filter(tracks)?;
    let mut args: Vec<String> = ["-hide_banner", "-nostdin", "-nostats", "-vn"]
        .map(String::from)
        .into();
    args.extend(concat_input(segments));
    args.extend([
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

/// The arguments (before the output path) that join `segments` into a clip.
///
/// Video and the tracks are copied as they are. A mix comes first, as the default track, as
/// most players (and sites) only play the first: [`mix_filter`]'s tracks added together, turned
/// up or down by `gain_db` and limited to -1 dBFS peaks. That's re-encoded, which is quick for a
/// couple of minutes of audio.
fn save_args(segments: &[String], tracks: &[AudioSource], gain_db: f64) -> Vec<String> {
    let mut args: Vec<String> = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y"]
        .map(String::from)
        .into();
    args.extend(concat_input(segments));

    match mix_filter(tracks) {
        None => args.extend(["-map", "0", "-c", "copy"].map(String::from)),
        Some(mix) => {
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
            let titles = std::iter::once("Mix").chain(tracks.iter().map(AudioSource::title));
            for (i, title) in titles.enumerate() {
                // MP4 keeps a track's title as its name; editors and players (VLC, Premiere) show
                // the handler name instead, so it's both.
                for tag in ["title", "handler_name"] {
                    args.push(format!("-metadata:s:a:{i}"));
                    args.push(format!("{tag}={title}"));
                }
                if i > 0 {
                    args.push(format!("-disposition:a:{i}"));
                    args.push("0".into());
                }
            }
        }
    }
    args.extend(["-movflags", "+faststart"].map(String::from));
    args
}

/// The lavfi source for `window`: D3D11 frames, which h264_mf takes as they are.
///
/// Windows.Graphics.Capture only sends a frame when the window changes, so fps fills the gaps;
/// width/height of -2 round the window's size down to even, which H.264 needs.
fn video_input(window: &WindowInfo, framerate: u32) -> String {
    format!(
        "gfxcapture=hwnd={}:max_framerate={framerate}:width=-2:height=-2,fps={framerate}",
        window.hwnd
    )
}

/// Splits the interleaved audio on stdin (input 1, two channels per track) into a stereo
/// stream per track, labelled `[t0]`, `[t1]`, ...
fn split_tracks_filter(tracks: usize) -> String {
    let splits: String = (0..tracks).map(|i| format!("[s{i}]")).collect();
    let pans: Vec<String> = (0..tracks)
        .map(|i| {
            let (l, r) = (i * 2, i * 2 + 1);
            format!("[s{i}]pan=stereo|c0=c{l}|c1=c{r}[t{i}]")
        })
        .collect();
    format!("[1:a]asplit={tracks}{splits};{}", pans.join(";"))
}

fn ffmpeg_args(
    config: &RecorderConfig,
    window: &WindowInfo,
    tracks: &[AudioSource],
) -> Vec<String> {
    let gop = (config.framerate * SEGMENT_SECONDS / 2).to_string();
    let mut args: Vec<String> = [
        "-hide_banner",
        "-nostats",
        "-loglevel",
        "warning",
        "-y",
        "-f",
        "lavfi",
        "-i",
        &video_input(window, config.framerate),
    ]
    .map(String::from)
    .into();
    if !tracks.is_empty() {
        args.extend(
            [
                // Audio: every track's raw PCM, interleaved, from audio::capture on stdin.
                "-thread_queue_size",
                "4096",
                "-f",
                "f32le",
                "-ar",
                &audio::SAMPLE_RATE.to_string(),
                "-ac",
                &(usize::from(audio::CHANNELS) * tracks.len()).to_string(),
                "-i",
                "pipe:0",
                "-filter_complex",
                &split_tracks_filter(tracks.len()),
            ]
            .map(String::from),
        );
    }
    args.extend(["-map".into(), "0:v".into()]);
    for (i, track) in tracks.iter().enumerate() {
        args.extend([
            "-map".into(),
            format!("[t{i}]"),
            format!("-metadata:s:a:{i}"),
            format!("title={}", track.title()),
        ]);
    }
    args.extend(
        [
            "-c:v",
            "h264_mf",
            "-hw_encoding",
            "1",
            "-b:v",
            &config.video_bitrate,
            "-g",
            &gop,
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-f",
            "segment",
            "-segment_time",
            &SEGMENT_SECONDS.to_string(),
            "-segment_format",
            "mpegts",
            "-segment_list",
            LIST_FILE,
            "-segment_list_type",
            "csv",
            "seg%06d.ts",
        ]
        .map(String::from),
    );
    args
}

fn supervise(shared: &Arc<Shared>) {
    let mut attempt = 0u32;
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
        attempt += 1;
        let dir = Arc::new(RunDir(shared.config.work_dir.join(format!("run{attempt}"))));

        let result = if window_exists(window.hwnd) {
            run_once(shared, &dir, &window, &tracks)
        } else {
            Err(format!("\"{}\" was closed", window.title))
        };
        shared.state.lock().unwrap().run = None;
        // Deletes the folder, unless a save is still reading it: then that save does, when done.
        drop(dir);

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
            let until = Instant::now() + Duration::from_secs(2);
            while Instant::now() < until && !shared.interrupted() {
                thread::sleep(Duration::from_millis(50));
            }
        }
    }
}

fn run_once(
    shared: &Arc<Shared>,
    run_dir: &Arc<RunDir>,
    window: &WindowInfo,
    tracks: &[AudioSource],
) -> Result<(), String> {
    let config = &shared.config;
    let dir = run_dir.path();
    fs::create_dir_all(dir).map_err(|e| format!("couldn't create {}: {e}", dir.display()))?;
    let log = fs::File::create(dir.join("ffmpeg.log")).map_err(|e| e.to_string())?;

    let mut child = no_window(&mut Command::new(&config.ffmpeg))
        .current_dir(dir)
        .args(ffmpeg_args(config, window, tracks))
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(log)
        .spawn()
        .map_err(|e| format!("couldn't start ffmpeg ({}): {e}", config.ffmpeg.display()))?;
    {
        use std::os::windows::io::AsRawHandle;
        process::kill_with_clipper(windows::Win32::Foundation::HANDLE(child.as_raw_handle()));
    }
    // Until `child` is handed to `shared.child` below, a failure here has to end ffmpeg itself:
    // dropping a Child doesn't, and the supervisor's retry would start another.
    fn end(mut child: Child, error: String) -> String {
        let _ = child.kill();
        let _ = child.wait();
        error
    }
    let Some(stdin) = child.stdin.take() else {
        return Err(end(child, "ffmpeg has no stdin".into()));
    };
    tracing::info!(dir = %dir.display(), ?window, ?tracks, "recording");

    let audio_stop = Arc::new(AtomicBool::new(false));
    let (levels, track_states) = (Levels::default(), TrackStates::default());
    // With no tracks, ffmpeg isn't given stdin as an input, so there's nothing to write.
    let audio = if tracks.is_empty() {
        drop(stdin);
        None
    } else {
        let (stop, tracks) = (audio_stop.clone(), tracks.to_vec());
        let (levels, states) = (levels.clone(), track_states.clone());
        match thread::Builder::new()
            .name("audio".into())
            .spawn(move || audio::capture(&tracks, audio::Pipe(stdin), stop, levels, states))
        {
            Ok(audio) => Some(audio),
            Err(e) => return Err(end(child, format!("couldn't start audio capture: {e}"))),
        }
    };

    *shared.child.lock().unwrap() = Some(child);
    {
        let mut state = shared.state.lock().unwrap();
        // Only if this run is still what's wanted. set_capture changes the window and clears
        // `run` under this lock, so a switch while this run was starting can't leave this run's
        // segments saveable under the new window's name. (The loop below ends this run.)
        if state.source.as_ref() == Some(window) && state.tracks == tracks {
            state.run = Some(Run {
                dir: run_dir.clone(),
                levels,
                track_states,
                tracks: tracks.to_vec(),
            });
        }
    }

    // Wait for ffmpeg to exit, deleting old segments as it goes, and ending it if its video
    // stops.
    let mut watch = StallWatch::new(Instant::now());
    let mut stalled = false;
    let exit = loop {
        thread::sleep(Duration::from_millis(250));
        let mut slot = shared.child.lock().unwrap();
        let Some(child) = slot.as_mut() else {
            break None; // stop(), set_capture() or a stall took it.
        };
        if let Ok(Some(status)) = child.try_wait() {
            slot.take();
            break Some(status);
        }
        drop(slot);
        let finished = read_segments(dir);
        delete_old_segments(dir, &finished, config.window + KEEP_EXTRA);
        if !stalled && watch.stalled(&finished, Instant::now()) {
            tracing::warn!(?window, "no video for {STALL_TIMEOUT:?}; starting over");
            stalled = true;
            // Nothing new can be saved from this run, and what it's writing now is audio alone.
            shared.state.lock().unwrap().run = None;
            shared.kill_child();
        }
        if audio.as_ref().is_some_and(|a| a.is_finished()) || shared.interrupted() {
            shared.kill_child();
        }
    };

    audio_stop.store(true, Ordering::Relaxed);
    let audio_result = audio.map_or(Ok(()), |audio| {
        audio.join().unwrap_or(Err("audio capture panicked".into()))
    });
    if shared.interrupted() {
        return Ok(());
    }
    if stalled {
        return Err(stalled_error(window));
    }
    let log = fs::read_to_string(dir.join("ffmpeg.log")).unwrap_or_default();
    let tail: Vec<&str> = log.lines().rev().take(5).collect();
    Err(match (audio_result, exit) {
        (Err(e), _) => format!("audio stopped: {e}"),
        (Ok(()), status) => format!(
            "ffmpeg exited ({}): {}",
            status.map_or("killed".into(), |s| s.to_string()),
            tail.into_iter().rev().collect::<Vec<_>>().join(" / ")
        ),
    })
}

fn delete_old_segments(dir: &Path, segments: &[Segment], keep: Duration) {
    let Some(newest) = segments.last().map(|s| s.end) else {
        return;
    };
    for segment in segments {
        if newest - segment.end > keep.as_secs_f64() {
            let _ = fs::remove_file(dir.join(&segment.name));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn segments(n: usize) -> Vec<Segment> {
        (0..n)
            .map(|i| Segment {
                name: segment_name(i),
                start: (i * 2) as f64,
                end: (i * 2 + 2) as f64,
            })
            .collect()
    }

    const WINDOW: Duration = Duration::from_secs(120);

    #[test]
    fn picks_enough_segments_for_the_window() {
        let picked = pick_segments(&segments(100), WINDOW, MIN_PARTIAL_BYTES);
        // 60 finished segments of 2s, then the one being written.
        assert_eq!(picked.len(), 61);
        assert_eq!(picked.first().unwrap(), &segment_name(40));
        assert_eq!(picked.last().unwrap(), &segment_name(100));
    }

    #[test]
    fn picks_everything_when_there_is_less_than_the_window() {
        let picked = pick_segments(&segments(3), WINDOW, MIN_PARTIAL_BYTES);
        assert_eq!(
            picked,
            vec![
                segment_name(0),
                segment_name(1),
                segment_name(2),
                segment_name(3)
            ]
        );
        assert_eq!(
            pick_segments(&[], WINDOW, MIN_PARTIAL_BYTES),
            vec![segment_name(0)]
        );
    }

    #[test]
    fn skips_a_segment_being_written_until_it_holds_enough() {
        // Just after a switch: nothing finished, and the first segment barely started.
        assert!(pick_segments(&[], WINDOW, 0).is_empty());
        assert!(pick_segments(&[], WINDOW, MIN_PARTIAL_BYTES - 1).is_empty());
        assert_eq!(
            pick_segments(&segments(2), WINDOW, 10),
            vec![segment_name(0), segment_name(1)]
        );
    }

    #[test]
    fn notices_when_segments_stop_coming() {
        let start = Instant::now();
        let at = |seconds: u64| start + Duration::from_secs(seconds);
        let mut watch = StallWatch::new(start);

        // A run starting up has until the timeout to finish its first segment.
        assert!(!watch.stalled(&[], at(9)));
        assert!(watch.stalled(&[], at(10)));

        // Each new segment restarts the clock...
        let mut watch = StallWatch::new(start);
        assert!(!watch.stalled(&segments(1), at(3)));
        assert!(!watch.stalled(&segments(2), at(12)));
        // ...and the same newest segment, however often it's read, doesn't.
        assert!(!watch.stalled(&segments(2), at(21)));
        assert!(watch.stalled(&segments(2), at(22)));
    }

    #[test]
    fn keeps_a_runs_folder_until_the_last_save_is_done() {
        let path = std::env::temp_dir().join(format!("clipper-run-{}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        let run = Arc::new(RunDir(path.clone()));
        let saving = run.clone();
        // The run ends while a save is still reading its segments.
        drop(run);
        assert!(path.exists());
        drop(saving);
        assert!(!path.exists());
    }

    #[test]
    fn reads_only_the_end_of_a_long_segment_list() {
        let dir = std::env::temp_dir().join(format!("clipper-list-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        // About 10 hours of 2s segments: far past the part that's read.
        let list: String = (0..18_000)
            .map(|i| {
                format!(
                    "{},{}.000000,{}.000000\n",
                    segment_name(i),
                    i * 2,
                    i * 2 + 2
                )
            })
            .collect();
        assert!(list.len() as u64 > LIST_TAIL_BYTES);
        fs::write(dir.join(LIST_FILE), list).unwrap();

        let finished = read_segments(&dir);
        let _ = fs::remove_dir_all(&dir);
        // Every line read is whole (the cut-off first one is skipped) and in order...
        assert!(finished.windows(2).all(|w| w[1].start == w[0].end));
        // ...it ends with the newest, and covers far more than a window.
        assert_eq!(finished.last().unwrap().name, segment_name(17_999));
        assert!(finished.len() > 1000);
        // The one being written follows the last listed, not the count read.
        assert_eq!(next_segment_name(&finished), segment_name(18_000));
        assert_eq!(next_segment_name(&[]), segment_name(0));
    }

    #[test]
    fn reports_how_much_is_actually_recorded() {
        // 2s segments: 3 recorded so far is 6s, however long the run has been going.
        assert_eq!(
            buffered_duration(&segments(3), WINDOW),
            Duration::from_secs(6)
        );
        assert_eq!(buffered_duration(&[], WINDOW), Duration::ZERO);
        // Never more than the window.
        assert_eq!(buffered_duration(&segments(100), WINDOW), WINDOW);
    }

    #[test]
    fn records_no_audio_without_tracks() {
        let config = RecorderConfig {
            ffmpeg: "ffmpeg".into(),
            work_dir: "x".into(),
            window: Duration::from_secs(120),
            framerate: 60,
            video_bitrate: "30M".into(),
        };
        let window = WindowInfo {
            hwnd: 42,
            title: "VALORANT".into(),
            exe: "VALORANT-Win64-Shipping.exe".into(),
            pid: 7,
        };
        let args = ffmpeg_args(&config, &window, &[]).join(" ");
        assert!(args.contains("gfxcapture=hwnd=42:"), "{args}");
        assert!(!args.contains("pipe:0"), "{args}");
        assert!(!args.contains("[1:a]"), "{args}");
        let save = save_args(&["seg000000.ts".into()], &[], 0.0).join(" ");
        assert!(save.contains("-map 0 -c copy"), "{save}");
    }

    #[test]
    fn splits_two_channels_per_track() {
        assert_eq!(
            split_tracks_filter(2),
            "[1:a]asplit=2[s0][s1];[s0]pan=stereo|c0=c0|c1=c1[t0];[s1]pan=stereo|c0=c2|c1=c3[t1]"
        );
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
        let args = save_args(&["seg000000.ts".into()], &tracks, 0.0).join(" ");
        assert!(args.contains("[0:a:0][0:a:1]amix=inputs=2"), "{args}");
        assert!(args.contains("-metadata:s:a:1 title=VALORANT"), "{args}");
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
        let args = save_args(&["seg000000.ts".into()], &tracks, 3.5).join(" ");
        assert!(args.contains("[0:a:0][0:a:2]amix=inputs=2"), "{args}");
        assert!(args.contains("volume=3.50dB"), "{args}");
        assert!(args.contains("-map [mix] -map 0:a"), "{args}");
        // The mix is a:0; the tracks follow it, titled.
        assert!(args.contains("-metadata:s:a:0 title=Mix"), "{args}");
        assert!(args.contains("-metadata:s:a:0 handler_name=Mix"), "{args}");
        assert!(args.contains("-metadata:s:a:1 title=Desktop"), "{args}");
        assert!(args.contains("-metadata:s:a:2 title=VALORANT"), "{args}");
        assert!(args.contains("-metadata:s:a:3 title=Microphone"), "{args}");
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
