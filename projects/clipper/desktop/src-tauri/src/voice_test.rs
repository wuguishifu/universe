//! Settings → Audio's voice test: a few seconds recorded from the chosen microphone, cleaned at
//! every voice isolation strength (clipper_capture's `voice::trial`), and written out as WAVs for
//! the UI to play, so the strength can be picked by ear.
//!
//! The takes go in `voice-test` in the app's local data folder, replacing the last test's. Each
//! test's files have their own names, so the UI's players don't play a cached earlier test.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use clipper_capture::audio::{self, AudioSink, CHANNELS, SAMPLE_RATE};
use clipper_capture::{AudioSource, Levels, Timestamp, TrackState, TrackStates, voice};
use serde::Serialize;

/// How long the test records. Mirrored by `VOICE_TEST_SECONDS` in
/// src/modules/settings/components/voice-test.tsx.
pub const SECONDS: u64 = 15;
const DIR: &str = "voice-test";

/// Set while a test runs. A second test at once would delete the first's takes while it's
/// writing them, or while they're being played; the UI can start one after being closed and
/// opened again mid-test, as it forgets the one it started.
static RUNNING: AtomicBool = AtomicBool::new(false);

/// The running test's claim on [`RUNNING`], given up when it's dropped.
struct Running;

impl Running {
    /// Claims the test, unless one's running.
    fn claim() -> Option<Self> {
        (!RUNNING.swap(true, Ordering::AcqRel)).then_some(Running)
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::Release);
    }
}

/// A finished test. Mirrored by `VoiceTest` in src/modules/tauri/lib/commands.ts.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceTest {
    /// How far the voice was over its noise, in dB; `None` if it couldn't be told.
    pub snr_db: Option<f64>,
    /// The strength Automatic would pick for it, in dB.
    pub auto_db: f32,
    pub takes: Vec<VoiceTake>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceTake {
    /// The most the noise was turned down by, in dB; `None` for the recording as it was.
    pub strength_db: Option<f32>,
    /// The WAV, playable through the asset protocol.
    pub path: PathBuf,
}

/// The microphone's samples, as they're captured.
#[derive(Default)]
struct Collect(Vec<u8>);

impl AudioSink for Collect {
    fn write(&mut self, _pts: Timestamp, interleaved: &[u8]) -> Result<(), String> {
        self.0.extend_from_slice(interleaved);
        Ok(())
    }
}

/// Records [`SECONDS`] from the microphone `device` (`None` for Windows' default), tries it at
/// every strength and writes the takes into `data_dir`'s `voice-test` folder.
pub fn run(device: Option<String>, data_dir: &Path) -> Result<VoiceTest, String> {
    let _running =
        Running::claim().ok_or("A mic test is already running: wait for it to finish.")?;
    let samples = record(device)?;
    let trial = voice::trial(&samples)?;
    let dir = data_dir.join(DIR);
    // The last test's takes are no use now.
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).map_err(|e| format!("couldn't make the test's folder: {e}"))?;
    let id = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    let takes = trial
        .takes
        .iter()
        .map(|(strength_db, samples)| {
            let name = strength_db.map_or("off".into(), |db| format!("{db}dB"));
            let path = dir.join(format!("{id}-{name}.wav"));
            fs::write(&path, wav(samples))
                .map_err(|e| format!("couldn't save the test's audio: {e}"))?;
            Ok(VoiceTake {
                strength_db: *strength_db,
                path,
            })
        })
        .collect::<Result<_, String>>()?;
    Ok(VoiceTest {
        snr_db: trial.snr_db,
        auto_db: trial.auto_db,
        takes,
    })
}

fn record(device: Option<String>) -> Result<Vec<f32>, String> {
    let stop = Arc::new(AtomicBool::new(false));
    let states = TrackStates::default();
    let mut collected = Collect::default();
    thread::scope(|scope| {
        let capture = {
            let (stop, states) = (stop.clone(), states.clone());
            let collected = &mut collected;
            scope.spawn(move || {
                audio::capture(
                    &[AudioSource::Microphone { device }],
                    collected,
                    stop,
                    Levels::default(),
                    states,
                )
            })
        };
        thread::sleep(Duration::from_secs(SECONDS));
        stop.store(true, Ordering::Relaxed);
        capture
            .join()
            .map_err(|_| "recording stopped".to_string())?
    })?;
    let samples: Vec<f32> = collected
        .0
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b))
        .collect();
    if samples.iter().all(|s| *s == 0.0) {
        let reason = states
            .lock()
            .unwrap()
            .first()
            .and_then(|state| match state {
                TrackState::Waiting { reason } | TrackState::Unavailable { reason } => {
                    Some(reason.clone())
                }
                _ => None,
            });
        return Err(reason.map_or_else(
            || "Nothing came from the microphone.".into(),
            |reason| format!("Nothing came from the microphone: {reason}"),
        ));
    }
    Ok(samples)
}

/// Stereo `samples` as a 32-bit float WAV.
fn wav(samples: &[f32]) -> Vec<u8> {
    let channels = CHANNELS;
    let data = (samples.len() * 4) as u32;
    let mut bytes = Vec::with_capacity(44 + samples.len() * 4);
    bytes.extend(b"RIFF");
    bytes.extend((36 + data).to_le_bytes());
    bytes.extend(b"WAVEfmt ");
    bytes.extend(16u32.to_le_bytes());
    bytes.extend(3u16.to_le_bytes()); // IEEE float
    bytes.extend(channels.to_le_bytes());
    bytes.extend(SAMPLE_RATE.to_le_bytes());
    bytes.extend((SAMPLE_RATE * u32::from(channels) * 4).to_le_bytes());
    bytes.extend((channels * 4).to_le_bytes());
    bytes.extend(32u16.to_le_bytes());
    bytes.extend(b"data");
    bytes.extend(data.to_le_bytes());
    bytes.extend(samples.iter().flat_map(|s| s.to_le_bytes()));
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runs_one_test_at_a_time() {
        let first = Running::claim().expect("nothing running yet");
        assert!(Running::claim().is_none());
        drop(first);
        assert!(Running::claim().is_some());
    }

    #[test]
    fn writes_a_float_wav() {
        let bytes = wav(&[0.5, -0.5, 0.25, -0.25]);
        assert_eq!(&bytes[..4], b"RIFF");
        assert_eq!(u32::from_le_bytes(bytes[4..8].try_into().unwrap()), 36 + 16);
        assert_eq!(&bytes[8..16], b"WAVEfmt ");
        // IEEE float, stereo, 48 kHz, 8 bytes a frame, 32 bits a sample.
        assert_eq!(u16::from_le_bytes([bytes[20], bytes[21]]), 3);
        assert_eq!(u16::from_le_bytes([bytes[22], bytes[23]]), 2);
        assert_eq!(
            u32::from_le_bytes(bytes[24..28].try_into().unwrap()),
            48_000
        );
        assert_eq!(u16::from_le_bytes([bytes[32], bytes[33]]), 8);
        assert_eq!(u16::from_le_bytes([bytes[34], bytes[35]]), 32);
        assert_eq!(&bytes[36..40], b"data");
        assert_eq!(u32::from_le_bytes(bytes[40..44].try_into().unwrap()), 16);
        assert_eq!(f32::from_le_bytes(bytes[44..48].try_into().unwrap()), 0.5);
    }
}
