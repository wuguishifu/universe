//! Audio: one WASAPI capture per source (everything the speakers play, one app's audio, or the
//! microphone), handed on together as one continuous stream of interleaved raw PCM, two
//! channels per source, to an [`AudioSink`]. Sharing one stream keeps the tracks in step with
//! each other: piped to ffmpeg ([`Pipe`]), which splits it back into a track per source, or
//! encoded in-process (see [`crate::audio_encode`]).
//!
//! A source that isn't there (an app that isn't running, a microphone that's unplugged) is
//! silence until it is: each source keeps trying, and starts capturing when it can, without the
//! stream (or the recording) starting over.

use std::collections::VecDeque;
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use wasapi::{AudioClient, DeviceEnumerator, Direction, SampleType, StreamMode, WaveFormat};

use crate::{Timestamp, process};

pub const SAMPLE_RATE: u32 = 48_000;
/// Per source.
pub const CHANNELS: u16 = 2;
/// One source's frame: 32-bit float samples, as ffmpeg's `f32le`.
pub const BYTES_PER_FRAME: usize = 4 * CHANNELS as usize;

/// How far behind the clock the stream is written, so every source has delivered its audio
/// for a moment before that moment is written out. A source with nothing by then is silent.
const LATENCY: Duration = Duration::from_millis(60);
/// A source holding more than this beyond what's been written (its clock runs fast, or it
/// delivered a burst) has its oldest audio dropped.
const MAX_QUEUED: Duration = Duration::from_millis(250);
const POLL: Duration = Duration::from_millis(10);

/// Somewhere audio comes from. Each is its own track.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AudioSource {
    /// Everything the default output device plays.
    Desktop,
    /// An input device: the one with this [`InputDevice::id`], or Windows' default. A chosen
    /// device that isn't connected is silence; there's no falling back to another.
    Microphone { device: Option<String> },
    /// What one process (and its children) plays, while it runs.
    App { pid: u32, name: String },
    /// What a program plays, whenever it's running: the process tree of any of `exes`, found
    /// when it starts (and again if it restarts). E.g. Discord.
    Program { name: String, exes: Vec<String> },
}

impl AudioSource {
    /// The track's title in a saved clip.
    pub fn title(&self) -> &str {
        match self {
            Self::Desktop => "Desktop",
            Self::Microphone { .. } => "Microphone",
            Self::App { name, .. } | Self::Program { name, .. } => name,
        }
    }

    /// Discord, whichever release of it is installed.
    pub fn discord() -> Self {
        Self::Program {
            name: "Discord".into(),
            exes: ["Discord.exe", "DiscordPTB.exe", "DiscordCanary.exe"]
                .map(String::from)
                .into(),
        }
    }
}

/// Which of `tracks` (by index) go into a clip's mix. With a Desktop track, that's Desktop and
/// the microphone: Desktop already has every app in it, so mixing them too would count them
/// twice. Without one, it's every track.
pub fn mixed_tracks(tracks: &[AudioSource]) -> Vec<usize> {
    let has_desktop = tracks.contains(&AudioSource::Desktop);
    (0..tracks.len())
        .filter(|&i| {
            !has_desktop
                || !matches!(
                    tracks[i],
                    AudioSource::App { .. } | AudioSource::Program { .. }
                )
        })
        .collect()
}

/// Whether a track is being captured, and if not, why.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum TrackState {
    #[default]
    Starting,
    Live,
    /// Silent until something expected happens, e.g. Discord starting.
    Waiting {
        reason: String,
    },
    /// Silent because something's wrong, e.g. the chosen microphone isn't connected.
    Unavailable {
        reason: String,
    },
}

/// Each track's [`TrackState`], in track order.
pub type TrackStates = Arc<Mutex<Vec<TrackState>>>;

/// How long a source that isn't there waits before trying again.
const RETRY: Duration = Duration::from_secs(1);

fn frames(duration: Duration) -> usize {
    (duration.as_secs_f64() * f64::from(SAMPLE_RATE)) as usize
}

type Queue = Arc<Mutex<VecDeque<u8>>>;

/// The largest sample magnitude in `bytes` (f32le), 0 to 1 for audio that isn't clipping.
fn peak(bytes: &[u8]) -> f32 {
    bytes
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b).abs())
        .filter(|s| s.is_finite())
        .fold(0.0, f32::max)
}

/// How long a meter holds a peak before falling to the current level, so a short sound can be
/// seen by a UI that only looks a few times a second.
const PEAK_HOLD: Duration = Duration::from_millis(300);

/// Each track's recent peak, for level meters: a sample magnitude, 0 to 1.
pub type Levels = Arc<Mutex<Vec<f32>>>;

/// Takes `n` frames from each queue and interleaves them: frame 0 of every source, then frame
/// 1, and so on. A source with fewer than `n` frames is padded with silence at the end. Returns
/// each source's peak in what was taken.
fn interleave(queues: &[Queue], n: usize, out: &mut Vec<u8>) -> Vec<f32> {
    let stride = BYTES_PER_FRAME * queues.len();
    out.clear();
    out.resize(n * stride, 0);
    let mut peaks = Vec::with_capacity(queues.len());
    for (i, queue) in queues.iter().enumerate() {
        let mut queue = queue.lock().unwrap();
        let available = (queue.len() / BYTES_PER_FRAME).min(n);
        let taken: Vec<u8> = queue.drain(..available * BYTES_PER_FRAME).collect();
        peaks.push(peak(&taken));
        for (frame, bytes) in taken.as_chunks::<BYTES_PER_FRAME>().0.iter().enumerate() {
            let at = frame * stride + i * BYTES_PER_FRAME;
            out[at..at + BYTES_PER_FRAME].copy_from_slice(bytes);
        }
        let excess = queue
            .len()
            .saturating_sub(frames(MAX_QUEUED) * BYTES_PER_FRAME);
        let excess = excess - excess % BYTES_PER_FRAME;
        queue.drain(..excess);
    }
    peaks
}

/// Where captured audio goes.
pub trait AudioSink: Send {
    /// Called once, before any audio, with the size of one frame of every source together (in
    /// bytes). Returns how many frames of silence it took in place of the first audio: the
    /// audio's clock starts that far in.
    fn begin(&mut self, _stride: usize) -> Result<usize, String> {
        Ok(0)
    }

    /// Takes the next stretch of audio: whole frames, every source's interleaved (see
    /// [`capture`]), the first captured at `pts`.
    fn write(&mut self, pts: Timestamp, interleaved: &[u8]) -> Result<(), String>;
}

impl<S: AudioSink + ?Sized> AudioSink for &mut S {
    fn begin(&mut self, stride: usize) -> Result<usize, String> {
        (**self).begin(stride)
    }

    fn write(&mut self, pts: Timestamp, interleaved: &[u8]) -> Result<(), String> {
        (**self).write(pts, interleaved)
    }
}

/// Audio thrown away, as it's captured: for metering levels alone.
pub struct Discard;

impl AudioSink for Discard {
    fn write(&mut self, _pts: Timestamp, _interleaved: &[u8]) -> Result<(), String> {
        Ok(())
    }
}

/// Audio written to a pipe (ffmpeg's stdin), as raw `f32le`.
pub struct Pipe<W>(pub W);

impl<W: Write + Send> AudioSink for Pipe<W> {
    /// The audio's first sample is its time zero, as the video's first frame is the video's.
    /// ffmpeg opens the video source first (Windows.Graphics.Capture takes ~300ms) and only then
    /// reads stdin, so stamping audio from when it was written would make it late by that much.
    /// Instead, silence fills the pipe until a write blocks: that's ffmpeg starting to read,
    /// which is when the clock starts.
    fn begin(&mut self, stride: usize) -> Result<usize, String> {
        prime(&mut self.0, stride)
    }

    fn write(&mut self, _pts: Timestamp, interleaved: &[u8]) -> Result<(), String> {
        self.0.write_all(interleaved).map_err(|e| e.to_string())?;
        self.0.flush().map_err(|e| e.to_string())
    }
}

/// When the frame `frames` into a stream that started at `start` was captured.
pub fn frame_time(start: Timestamp, frames: usize) -> Timestamp {
    Timestamp(
        start.0
            + (frames as i128 * i128::from(Timestamp::TICKS_PER_SECOND) / i128::from(SAMPLE_RATE))
                as i64,
    )
}

/// Captures every source and hands them to `out` as one interleaved `f32le` stream at
/// [`SAMPLE_RATE`], with [`CHANNELS`] per source in the order given, until `stop` is set or a
/// write fails.
///
/// The stream runs on the wall clock: one second of output is always one second of time, which
/// keeps it in step with the video it's muxed with. Sources that deliver nothing (loopback while
/// nothing plays, an app that's quiet, a source that failed to start) are written as silence.
/// Each source's [`TrackState`] is kept in `states`, and its recent peak in `levels`, in the
/// same order.
pub fn capture(
    sources: &[AudioSource],
    mut out: impl AudioSink,
    stop: Arc<AtomicBool>,
    levels: Levels,
    states: TrackStates,
) -> Result<(), String> {
    *states.lock().unwrap() = vec![TrackState::Starting; sources.len()];
    let queues: Vec<Queue> = sources.iter().map(|_| Queue::default()).collect();
    let threads: Vec<_> = sources
        .iter()
        .zip(&queues)
        .enumerate()
        .map(|(i, (source, queue))| {
            let (source, queue, stop, states) =
                (source.clone(), queue.clone(), stop.clone(), states.clone());
            thread::Builder::new()
                .name(format!("audio: {}", source.title()))
                .spawn(move || {
                    supervise_source(&source, &queue, &stop, |state| {
                        let mut states = states.lock().unwrap();
                        let Some(slot) = states.get_mut(i) else {
                            return;
                        };
                        if *slot != state {
                            if let TrackState::Waiting { reason }
                            | TrackState::Unavailable { reason } = &state
                            {
                                tracing::info!(track = source.title(), reason, "track is silent");
                            }
                            *slot = state;
                        }
                    });
                })
        })
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;

    let stride = BYTES_PER_FRAME * sources.len();
    let result = (|| {
        let primed = out.begin(stride)?;
        let start = Instant::now();
        // The same moment on the capture clock, which video is stamped on too.
        let clock = Timestamp::now();
        let primed_for = Duration::from_secs_f64(primed as f64 / f64::from(SAMPLE_RATE));
        // The silence stands in for the first `primed_for` after that; what's captured in that
        // time is dropped, so everything after lands at the time it was captured.
        let mut dropped_early_audio = false;
        let mut written = primed;
        let mut buf = Vec::new();
        let mut held: Vec<(f32, Instant)> = vec![(0.0, start); sources.len()];
        while !stop.load(Ordering::Relaxed) {
            // Checked before sleeping: with nothing primed, the audio from `start` on is kept,
            // as its stamps say, not what comes after the first sleep.
            if !dropped_early_audio && start.elapsed() >= primed_for {
                for queue in &queues {
                    queue.lock().unwrap().clear();
                }
                dropped_early_audio = true;
            }
            thread::sleep(POLL);
            let target = frames(start.elapsed().saturating_sub(LATENCY));
            if target <= written {
                continue;
            }
            let peaks = interleave(&queues, target - written, &mut buf);
            let now = Instant::now();
            for ((level, at), peak) in held.iter_mut().zip(peaks) {
                if peak >= *level || now - *at > PEAK_HOLD {
                    (*level, *at) = (peak, now);
                }
            }
            *levels.lock().unwrap() = held.iter().map(|(level, _)| *level).collect();
            out.write(frame_time(clock, written), &buf)?;
            written = target;
        }
        Ok(())
    })();

    stop.store(true, Ordering::Relaxed);
    for thread in threads {
        let _ = thread.join();
    }
    result
}

/// Writes silence until a write blocks for a moment, meaning the pipe was full until its reader
/// started reading. Returns how many frames were written. Stops after a few pipe buffers' worth
/// if nothing blocks (the reader was already reading).
fn prime(out: &mut impl Write, stride: usize) -> Result<usize, String> {
    // Windows pipes buffer 64KB; this is well past that.
    const MAX_BYTES: usize = 256 * 1024;
    const BLOCKED: Duration = Duration::from_millis(20);
    let chunk_frames = (4096 / stride).max(1);
    let chunk = vec![0u8; chunk_frames * stride];
    let mut frames = 0;
    while frames * stride < MAX_BYTES {
        let started = Instant::now();
        out.write_all(&chunk).map_err(|e| e.to_string())?;
        out.flush().map_err(|e| e.to_string())?;
        frames += chunk_frames;
        if started.elapsed() >= BLOCKED {
            tracing::debug!(
                waited_ms = started.elapsed().as_millis() as u64,
                "audio clock started"
            );
            break;
        }
    }
    Ok(frames)
}

fn wasapi_err(what: &'static str) -> impl Fn(wasapi::WasapiError) -> String {
    move |e| format!("{what} ({e})")
}

/// A source ready to capture from.
struct Connected {
    client: AudioClient,
    /// Process loopback only works event-driven; devices are polled.
    events: bool,
    /// The process being captured, which ends the capture when it exits.
    process: Option<u32>,
}

/// Why a source can't be captured right now.
enum NotConnected {
    /// Something expected, e.g. Discord isn't running.
    Waiting(String),
    /// Something wrong, e.g. the chosen microphone isn't connected.
    Unavailable(String),
}

fn audio_format() -> WaveFormat {
    WaveFormat::new(
        32,
        32,
        SampleType::Float,
        SAMPLE_RATE as usize,
        CHANNELS as usize,
        None,
    )
}

/// Opens the client a source is captured from: loopback of the output device, the input
/// device, or process loopback of one app.
fn connect(source: &AudioSource) -> Result<Connected, NotConnected> {
    use NotConnected::{Unavailable, Waiting};
    let fail =
        |what: &'static str| move |e: wasapi::WasapiError| Unavailable(format!("{what} ({e})"));

    let (mut client, mode, events, process) = match source {
        AudioSource::Desktop | AudioSource::Microphone { .. } => {
            let enumerator =
                DeviceEnumerator::new().map_err(fail("couldn't list audio devices"))?;
            let device = match source {
                AudioSource::Microphone { device: Some(id) } => {
                    let device = enumerator
                        .get_device(id)
                        .map_err(|_| Unavailable("The chosen microphone isn't connected".into()))?;
                    if !matches!(device.get_state(), Ok(wasapi::DeviceState::Active)) {
                        let name = device
                            .get_friendlyname()
                            .unwrap_or_else(|_| "The chosen microphone".into());
                        return Err(Unavailable(format!("{name} isn't connected")));
                    }
                    device
                }
                AudioSource::Microphone { device: None } => enumerator
                    .get_default_device(Direction::Capture)
                    .map_err(|_| Unavailable("No microphone is connected".into()))?,
                _ => enumerator
                    .get_default_device(Direction::Render)
                    .map_err(|_| Unavailable("No speakers or headphones are connected".into()))?,
            };
            tracing::info!(
                track = source.title(),
                device = %device.get_friendlyname().unwrap_or_default(),
                "capturing"
            );
            let client = device
                .get_iaudioclient()
                .map_err(fail("couldn't open the device"))?;
            // Polled: loopback doesn't signal events on older Windows builds. A 1s buffer leaves
            // room for a slow read.
            let mode = StreamMode::PollingShared {
                autoconvert: true,
                buffer_duration_hns: 10_000_000,
            };
            (client, mode, false, None)
        }
        AudioSource::App { name, .. } | AudioSource::Program { name, .. } => {
            let pid = match source {
                AudioSource::Program { exes, .. } => process::find_process_tree(exes),
                AudioSource::App { pid, .. } => Some(*pid).filter(|&p| process::process_alive(p)),
                _ => None,
            }
            .ok_or_else(|| Waiting(format!("{name} isn't running")))?;
            tracing::info!(track = %name, pid, "capturing");
            let client = AudioClient::new_application_loopback_client(pid, true)
                .map_err(fail("couldn't capture the app"))?;
            let mode = StreamMode::EventsShared {
                autoconvert: true,
                buffer_duration_hns: 0,
            };
            (client, mode, true, Some(pid))
        }
    };
    // Capturing from a render device is loopback.
    client
        .initialize_client(&audio_format(), Direction::Capture, mode, None)
        .map_err(fail("couldn't start capturing"))?;
    Ok(Connected {
        client,
        events,
        process,
    })
}

/// Sleeps for `duration`, or less if `stop` is set.
fn wait(stop: &AtomicBool, duration: Duration) {
    let until = Instant::now() + duration;
    while !stop.load(Ordering::Relaxed) && Instant::now() < until {
        thread::sleep(POLL);
    }
}

/// Captures `source` into `queue` until `stop` is set, connecting whenever it can: when the
/// program starts, the microphone's plugged in, or after an error. Reports each change to
/// `set_state`.
fn supervise_source(
    source: &AudioSource,
    queue: &Queue,
    stop: &AtomicBool,
    set_state: impl Fn(TrackState),
) {
    let hr = wasapi::initialize_mta();
    if hr.is_err() {
        set_state(TrackState::Unavailable {
            reason: format!("couldn't initialize COM ({hr:?})"),
        });
        return;
    }
    while !stop.load(Ordering::Relaxed) {
        match connect(source) {
            Ok(connected) => {
                set_state(TrackState::Live);
                if let Err(reason) = stream(&connected, queue, stop) {
                    set_state(TrackState::Unavailable { reason });
                }
            }
            Err(NotConnected::Waiting(reason)) => set_state(TrackState::Waiting { reason }),
            Err(NotConnected::Unavailable(reason)) => set_state(TrackState::Unavailable { reason }),
        }
        wait(stop, RETRY);
    }
}

/// Reads from a connected source into `queue` until `stop` is set or its process exits
/// (`Ok`), or it fails, e.g. the device was unplugged (`Err`).
fn stream(connected: &Connected, queue: &Queue, stop: &AtomicBool) -> Result<(), String> {
    let client = &connected.client;
    let event = if connected.events {
        Some(
            client
                .set_get_eventhandle()
                .map_err(wasapi_err("couldn't start capturing"))?,
        )
    } else {
        None
    };
    let capture = client
        .get_audiocaptureclient()
        .map_err(wasapi_err("couldn't start capturing"))?;
    client
        .start_stream()
        .map_err(wasapi_err("couldn't start capturing"))?;

    let mut local = VecDeque::new();
    let mut checked = Instant::now();
    let result = (|| {
        while !stop.load(Ordering::Relaxed) {
            match &event {
                // Quiet apps send no events; the timeout keeps `stop` checked.
                Some(event) => {
                    let _ = event.wait_for_event(20);
                }
                None => thread::sleep(POLL / 2),
            }
            while capture
                .get_next_packet_size()
                .map_err(wasapi_err("stopped"))?
                .unwrap_or(0)
                > 0
            {
                capture
                    .read_from_device_to_deque(&mut local)
                    .map_err(wasapi_err("stopped"))?;
            }
            if !local.is_empty() {
                queue.lock().unwrap().extend(local.drain(..));
            }
            // Process loopback carries on, silently, after its process exits.
            if let Some(pid) = connected.process
                && checked.elapsed() >= RETRY
            {
                checked = Instant::now();
                if !process::process_alive(pid) {
                    return Ok(());
                }
            }
        }
        Ok(())
    })();
    let _ = client.stop_stream();
    result
}

/// A microphone, or any other input device.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InputDevice {
    /// Windows' ID for the device, which stays the same across restarts.
    pub id: String,
    pub name: String,
    /// Whether it's Windows' default input device.
    pub is_default: bool,
    /// Whether it's the default for calls (what Discord and Teams use by default).
    pub is_communications_default: bool,
}

/// The input devices that are plugged in and enabled.
pub fn list_input_devices() -> Result<Vec<InputDevice>, String> {
    thread::spawn(|| {
        let _ = wasapi::initialize_mta();
        let enumerator = DeviceEnumerator::new().map_err(wasapi_err("couldn't list devices"))?;
        let default_id = |role| {
            enumerator
                .get_default_device_for_role(Direction::Capture, role)
                .and_then(|d| d.get_id())
                .ok()
        };
        let default = default_id(wasapi::Role::Console);
        let communications = default_id(wasapi::Role::Communications);
        let devices = enumerator
            .get_device_collection(Direction::Capture)
            .map_err(wasapi_err("couldn't list devices"))?;
        let mut list = Vec::new();
        for i in 0..devices.get_nbr_devices().unwrap_or(0) {
            let Ok(device) = devices.get_device_at_index(i) else {
                continue;
            };
            let Ok(id) = device.get_id() else { continue };
            list.push(InputDevice {
                is_default: default.as_ref() == Some(&id),
                is_communications_default: communications.as_ref() == Some(&id),
                name: device.get_friendlyname().unwrap_or_else(|_| id.clone()),
                id,
            });
        }
        Ok(list)
    })
    .join()
    .unwrap_or_else(|_| Err("listing input devices panicked".into()))
}

/// An app with an audio session on the default output device: one that's playing, or has.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioApp {
    pub pid: u32,
    /// The executable's name without `.exe`, e.g. `Discord`.
    pub name: String,
}

/// The apps that can be captured as their own track, by name.
pub fn list_audio_apps() -> Result<Vec<AudioApp>, String> {
    // COM on a thread of its own: the caller may be a UI thread set up for another apartment.
    thread::spawn(|| {
        let _ = wasapi::initialize_mta();
        let sessions = DeviceEnumerator::new()
            .and_then(|e| e.get_default_device(Direction::Render))
            .and_then(|d| d.get_iaudiosessionmanager())
            .and_then(|m| m.get_audiosessionenumerator())
            .map_err(wasapi_err("couldn't list audio sessions"))?;
        let own_pid = std::process::id();
        let mut apps: Vec<AudioApp> = Vec::new();
        for i in 0..sessions.get_count().unwrap_or(0) {
            let Ok(pid) = sessions.get_session(i).and_then(|s| s.get_process_id()) else {
                continue;
            };
            // 0 is system sounds.
            if pid == 0 || pid == own_pid || apps.iter().any(|a| a.pid == pid) {
                continue;
            }
            let exe = crate::window_list::exe_name(pid);
            let name = exe.strip_suffix(".exe").unwrap_or(&exe);
            if !name.is_empty() {
                apps.push(AudioApp {
                    pid,
                    name: name.to_owned(),
                });
            }
        }
        apps.sort_by_key(|a| a.name.to_lowercase());
        Ok(apps)
    })
    .join()
    .unwrap_or_else(|_| Err("listing audio sessions panicked".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn queue(frames: &[u8]) -> Queue {
        // Each frame is BYTES_PER_FRAME copies of one marker byte.
        Arc::new(Mutex::new(
            frames.iter().flat_map(|&b| [b; BYTES_PER_FRAME]).collect(),
        ))
    }

    fn markers(out: &[u8]) -> Vec<u8> {
        out.as_chunks::<BYTES_PER_FRAME>()
            .0
            .iter()
            .map(|f| f[0])
            .collect()
    }

    #[test]
    fn interleaves_sources_frame_by_frame() {
        let queues = [queue(&[1, 2, 3]), queue(&[7, 8, 9])];
        let mut out = Vec::new();
        interleave(&queues, 3, &mut out);
        assert_eq!(markers(&out), vec![1, 7, 2, 8, 3, 9]);
        assert!(queues.iter().all(|q| q.lock().unwrap().is_empty()));
    }

    #[test]
    fn pads_a_short_source_with_silence_and_keeps_the_rest() {
        let queues = [queue(&[1]), queue(&[7, 8, 9])];
        let mut out = Vec::new();
        interleave(&queues, 2, &mut out);
        assert_eq!(markers(&out), vec![1, 7, 0, 8]);
        // What wasn't needed yet waits for the next write.
        assert_eq!(queues[1].lock().unwrap().len(), BYTES_PER_FRAME);
    }

    #[test]
    fn drops_the_oldest_audio_past_the_limit() {
        let limit = frames(MAX_QUEUED);
        let queues = [queue(&vec![5; limit + 100])];
        let mut out = Vec::new();
        interleave(&queues, 10, &mut out);
        assert_eq!(queues[0].lock().unwrap().len(), limit * BYTES_PER_FRAME);
    }

    #[test]
    fn reports_each_source_peak() {
        let loud: Vec<u8> = [0.5f32, -0.9, 0.1, 0.2]
            .iter()
            .flat_map(|s| s.to_le_bytes())
            .collect();
        let queues = [
            Arc::new(Mutex::new(loud.into_iter().collect())),
            Queue::default(),
        ];
        let mut out = Vec::new();
        assert_eq!(interleave(&queues, 2, &mut out), vec![0.9, 0.0]);
    }

    #[test]
    fn times_frames_from_the_start_without_rounding_adding_up() {
        let start = Timestamp(5_000_000);
        assert_eq!(frame_time(start, 0), start);
        // 480 frames are 10ms; a whole hour's worth is still exact.
        assert_eq!(frame_time(start, 480), Timestamp(5_100_000));
        let hour = 48_000 * 3600;
        assert_eq!(
            frame_time(start, hour),
            Timestamp(start.0 + 3600 * Timestamp::TICKS_PER_SECOND)
        );
    }

    #[test]
    fn titles_and_mixes_tracks() {
        let app = AudioSource::App {
            pid: 1,
            name: "VALORANT".into(),
        };
        assert_eq!(app.title(), "VALORANT");
        let mic = AudioSource::Microphone { device: None };
        // Desktop already has the app in it.
        assert_eq!(
            mixed_tracks(&[AudioSource::Desktop, app.clone(), mic.clone()]),
            vec![0, 2]
        );
        // Without Desktop, the app is the game audio, so it's mixed.
        assert_eq!(mixed_tracks(&[app, mic.clone()]), vec![0, 1]);
        // Discord is in Desktop too.
        assert_eq!(
            mixed_tracks(&[AudioSource::Desktop, AudioSource::discord(), mic]),
            vec![0, 2]
        );
        assert_eq!(AudioSource::discord().title(), "Discord");
    }
}
