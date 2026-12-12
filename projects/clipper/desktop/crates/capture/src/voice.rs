//! Voice isolation: a microphone's background noise (hiss, fans, keyboard) taken out of the Mix
//! with DeepFilterNet3 when a clip is saved, before the Mix is measured and balanced (see
//! [`crate::mix`]). Turning a quiet microphone up turns its noise up with it; taken out first,
//! the voice is what's measured and turned up.
//!
//! The model runs on 48 kHz mono, so a voice's two channels are averaged, cleaned, and put back
//! in both. Its output lags its input (the STFT window plus the model's lookahead): that much
//! silence is fed in after the voice and the same is cut off the front, so the cleaned voice
//! lines up with the rest of the clip and is just as long.
//!
//! A voice is brought to an ordinary level for the model and turned back after (see
//! [`MODEL_LUFS`]), so a quiet microphone comes out as quiet as it went in, only cleaner.
//!
//! Noise is turned down by at most [`ATTENUATION_LIMIT_DB`] rather than removed outright: full
//! suppression can leave a voice sounding hollow, and [`crate::mix::gate`] deals with what's left
//! between words.

use std::sync::Mutex;
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread;

use df::tract::{DfParams, DfTract, RuntimeParams};
use ndarray::{ArrayView2, ArrayViewMut2};

use crate::audio::{CHANNELS, SAMPLE_RATE};
use crate::mix;

/// The most noise is turned down by.
pub const ATTENUATION_LIMIT_DB: f32 = 30.0;
/// How loud a voice is made for the model, and turned back after: it was trained on speech at
/// ordinary levels, and takes a very quiet microphone (peaks 40 dB under full scale) for noise
/// from end to end.
const MODEL_LUFS: f64 = -23.0;
/// ...as long as its peaks stay under this.
const MODEL_PEAK: f32 = 0.9;

/// A voice in mono, to be cleaned, and where to send it back.
struct Job {
    mono: Vec<f32>,
    reply: Sender<Result<Vec<f32>, String>>,
}

/// The thread voices are cleaned on. The model can't move between threads, and loading it
/// (unpacking and optimizing the network) takes a while, so one thread loads it once and keeps
/// it; `None` until the first voice, or [`warm_up`].
static WORKER: Mutex<Option<Sender<Job>>> = Mutex::new(None);

fn worker() -> Sender<Job> {
    let mut worker = WORKER.lock().unwrap();
    worker
        .get_or_insert_with(|| {
            let (jobs, receive) = mpsc::channel();
            thread::Builder::new()
                .name("voice-isolation".into())
                .spawn(move || work(&receive))
                .expect("couldn't start the voice isolation thread");
            jobs
        })
        .clone()
}

fn work(jobs: &Receiver<Job>) {
    let model = load();
    if let Err(e) = &model {
        tracing::warn!("{e}");
    }
    for job in jobs {
        // Each voice gets a fresh clone: the model keeps state from one frame to the next.
        let clean = match &model {
            Ok(model) => run(model.clone(), job.mono),
            Err(e) => Err(e.clone()),
        };
        let _ = job.reply.send(clean);
    }
}

fn load() -> Result<DfTract, String> {
    let params = RuntimeParams::default_with_ch(1).with_atten_lim(ATTENUATION_LIMIT_DB);
    let model = DfTract::new(DfParams::default(), &params)
        .map_err(|e| format!("couldn't load the voice isolation model: {e}"))?;
    if model.sr != SAMPLE_RATE as usize {
        return Err(format!(
            "the voice isolation model runs at {} Hz, not {SAMPLE_RATE}",
            model.sr
        ));
    }
    Ok(model)
}

/// `mono`, cleaned: just as long, and lined up with it.
fn run(mut model: DfTract, mut mono: Vec<f32>) -> Result<Vec<f32>, String> {
    let hop = model.hop_size;
    let delay = model.fft_size - model.hop_size + model.lookahead * hop;
    let frames = mono.len();
    // The delay's worth of silence pushes the voice's end out; rounded up to whole hops.
    mono.resize((frames + delay).div_ceil(hop) * hop, 0.0);
    let mut clean = vec![0.0; mono.len()];
    for (noisy, enhanced) in mono.chunks_exact(hop).zip(clean.chunks_exact_mut(hop)) {
        let noisy = ArrayView2::from_shape((1, hop), noisy).expect("one channel of one hop");
        let enhanced =
            ArrayViewMut2::from_shape((1, hop), enhanced).expect("one channel of one hop");
        model
            .process(noisy, enhanced)
            .map_err(|e| format!("couldn't isolate the voice: {e}"))?;
    }
    clean.drain(..delay);
    clean.truncate(frames);
    Ok(clean)
}

/// Starts loading the model now rather than at the first save, so that save isn't slower than
/// the rest.
pub fn warm_up() {
    worker();
}

/// Stereo `samples` of a voice with its background noise taken out: just as long, and lined up
/// with them.
pub fn isolate(samples: &[f32]) -> Result<Vec<f32>, String> {
    let channels = usize::from(CHANNELS);
    let gain = level_gain(samples);
    let mono = samples
        .chunks_exact(channels)
        .map(|frame| frame.iter().sum::<f32>() / channels as f32 * gain)
        .collect();
    let (reply, answer) = mpsc::channel();
    let stopped = || {
        // Let the next voice start a new thread.
        WORKER.lock().unwrap().take();
        "voice isolation stopped".to_string()
    };
    worker().send(Job { mono, reply }).map_err(|_| stopped())?;
    let clean = answer.recv().map_err(|_| stopped())??;
    Ok(clean
        .into_iter()
        .flat_map(|s| std::iter::repeat_n(s / gain, channels))
        .collect())
}

/// What to multiply a voice by to bring it to [`MODEL_LUFS`], short of its peaks going over
/// [`MODEL_PEAK`]; 1 if it's silent.
fn level_gain(samples: &[f32]) -> f32 {
    let Some(loudness) = mix::loudness(samples) else {
        return 1.0;
    };
    let peak = samples.iter().fold(0.0f32, |p, s| p.max(s.abs()));
    let gain = 10f32.powf((MODEL_LUFS - loudness) as f32 / 20.0);
    gain.min(MODEL_PEAK / peak)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Stereo white noise, `seconds` long, at `amplitude` (a fixed seed, so it's the same
    /// every run).
    fn hiss(seconds: f32, amplitude: f32) -> Vec<f32> {
        let frames = (seconds * SAMPLE_RATE as f32) as usize;
        let mut state = 0x2545_f491_u32;
        (0..frames)
            .flat_map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                let s = (state as f32 / u32::MAX as f32 * 2.0 - 1.0) * amplitude;
                [s, s]
            })
            .collect()
    }

    /// Something voice-like: a few harmonics of a pitch that moves, in syllables with gaps.
    fn speech(seconds: f32, amplitude: f32) -> Vec<f32> {
        let frames = (seconds * SAMPLE_RATE as f32) as usize;
        let rate = SAMPLE_RATE as f32;
        let mut phase = 0.0f32;
        (0..frames)
            .flat_map(|i| {
                let t = i as f32 / rate;
                let pitch = 140.0 + 30.0 * (t * 1.3 * std::f32::consts::TAU).sin();
                phase += pitch / rate * std::f32::consts::TAU;
                // 4 syllables a second, each 180ms on and 70ms off.
                let on = (t * 4.0).fract() < 0.72;
                let s = if on {
                    (1..=6)
                        .map(|h| (phase * h as f32).sin() / h as f32)
                        .sum::<f32>()
                        * amplitude
                } else {
                    0.0
                };
                [s, s]
            })
            .collect()
    }

    fn rms_db(samples: &[f32]) -> f64 {
        let power = samples.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>()
            / samples.len().max(1) as f64;
        10.0 * power.log10()
    }

    #[test]
    fn keeps_the_length_and_both_channels() {
        let noisy: Vec<f32> = speech(1.3, 0.1)
            .iter()
            .zip(hiss(1.3, 0.01))
            .map(|(a, b)| a + b)
            .collect();
        let clean = isolate(&noisy).unwrap();
        assert_eq!(clean.len(), noisy.len());
        assert!(clean.as_chunks::<2>().0.iter().all(|f| f[0] == f[1]));
    }

    #[test]
    fn takes_out_hiss_on_its_own() {
        let noisy = hiss(3.0, 0.02);
        let clean = isolate(&noisy).unwrap();
        // Past the first half second, while it learns what the noise is.
        let settled = SAMPLE_RATE as usize;
        let drop = rms_db(&noisy[settled..]) - rms_db(&clean[settled..]);
        assert!(drop > 20.0, "hiss only down {drop:.1} dB");
        // But not by more than the limit, and a little.
        assert!(
            drop < f64::from(ATTENUATION_LIMIT_DB) + 3.0,
            "down {drop:.1} dB"
        );
    }

    #[test]
    fn keeps_the_voice_in_line_with_the_clip() {
        // The cleaned voice should follow the voice that went in, sample for sample: not shifted
        // by the model's delay, and not turned to mush. (A synthetic voice isn't speech, so the
        // model turns it down some: only its shape is checked, not its level.)
        let voice = speech(4.0, 0.1);
        let noisy: Vec<f32> = voice
            .iter()
            .zip(hiss(4.0, 0.003))
            .map(|(a, b)| a + b)
            .collect();
        let clean = isolate(&noisy).unwrap();
        let settled = SAMPLE_RATE as usize * 2;
        let (x, v) = (&clean[settled..], &voice[settled..]);
        let dot = |a: &[f32], b: &[f32]| -> f64 {
            a.iter()
                .zip(b)
                .map(|(a, b)| f64::from(*a) * f64::from(*b))
                .sum()
        };
        let correlation = dot(x, v) / (dot(x, x) * dot(v, v)).sqrt();
        assert!(correlation > 0.95, "correlation {correlation:.3}");
    }

    #[test]
    fn cleans_a_quiet_voice_like_a_loud_one() {
        // A microphone 40 dB quieter comes out 40 dB quieter, and cleaned the same: not taken
        // for noise from end to end.
        let noisy: Vec<f32> = speech(3.0, 0.1)
            .iter()
            .zip(hiss(3.0, 0.003))
            .map(|(a, b)| a + b)
            .collect();
        let quiet: Vec<f32> = noisy.iter().map(|s| s * 0.01).collect();
        let (loud, quiet) = (isolate(&noisy).unwrap(), isolate(&quiet).unwrap());
        let settled = SAMPLE_RATE as usize;
        let apart = rms_db(&loud[settled..]) - rms_db(&quiet[settled..]);
        assert!((apart - 40.0).abs() < 0.5, "{apart:.2} dB apart");
    }

    /// How long a two-minute clip's voice takes: `cargo test -p clipper-capture --release --lib
    /// voice::tests::times_a_long_clip -- --ignored --nocapture`.
    #[test]
    #[ignore = "a benchmark"]
    fn times_a_long_clip() {
        let noisy: Vec<f32> = speech(120.0, 0.1)
            .iter()
            .zip(hiss(120.0, 0.01))
            .map(|(a, b)| a + b)
            .collect();
        let loading = std::time::Instant::now();
        isolate(&[]).unwrap();
        let loaded_in = loading.elapsed();
        let started = std::time::Instant::now();
        isolate(&noisy).unwrap();
        let took = started.elapsed();
        println!(
            "model loaded in {loaded_in:?}; 120s isolated in {took:?} (real-time factor {:.3})",
            took.as_secs_f64() / 120.0
        );
    }

    #[test]
    fn leaves_silence_silent() {
        let silent = vec![0.0; SAMPLE_RATE as usize * 2];
        assert!(isolate(&silent).unwrap().iter().all(|s| *s == 0.0));
        assert!(isolate(&[]).unwrap().is_empty());
    }
}
