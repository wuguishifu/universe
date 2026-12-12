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
//! Noise is turned down by at most a limit rather than removed outright: the model's output with
//! some of the original mixed back in. Full suppression takes some of the voice with the noise,
//! and [`crate::mix::gate`] deals with what's left between words. The limit is a [`Strength`]:
//! one picked in settings, or [`Strength::Auto`], which cleans a noisier microphone harder (see
//! [`auto_limit_db`]).

use std::sync::Mutex;
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread;

use df::tract::{DfParams, DfTract, RuntimeParams};
use ndarray::{ArrayView2, ArrayViewMut2};

use crate::audio::{CHANNELS, SAMPLE_RATE};
use crate::mix;

/// The strengths offered in settings, strongest first: the most noise is turned down by, in dB.
pub const STRENGTHS_DB: [f32; 4] = [STRONGEST_DB, 18.0, 12.0, GENTLEST_DB];
/// The strongest [`Strength::Auto`] goes, for a microphone with [`NOISY_SNR_DB`] or less...
pub const STRONGEST_DB: f32 = 30.0;
/// ...and the gentlest, for one with [`CLEAN_SNR_DB`] or more. A clean voice has little noise to
/// lose, and more to lose to the model than it gains.
pub const GENTLEST_DB: f32 = 6.0;
/// How far a voice is over its noise floor (see [`snr_db`]) for [`Strength::Auto`] to go
/// strongest...
pub const NOISY_SNR_DB: f64 = 30.0;
/// ...and gentlest. In between, it goes in proportion.
pub const CLEAN_SNR_DB: f64 = 42.0;
/// [`snr_db`]'s blocks: 20ms.
const SNR_BLOCK: usize = SAMPLE_RATE as usize / 50;

/// How hard a voice is cleaned.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Strength {
    /// By how noisy it is: see [`auto_limit_db`].
    Auto,
    /// Noise turned down by at most this many dB.
    Fixed(f32),
}

impl Strength {
    /// The most `samples`' noise is turned down by.
    pub fn limit_db(self, samples: &[f32]) -> f32 {
        match self {
            Strength::Auto => auto_limit_db(snr_db(samples)),
            Strength::Fixed(db) => db,
        }
    }
}

/// How far stereo `samples` of a voice are over their noise floor, in dB: the level 90% of its
/// 20ms blocks are under (the voice) less the level 10% are under (the noise between words),
/// digital silence aside. `None` if there's too little to tell.
pub fn snr_db(samples: &[f32]) -> Option<f64> {
    let channels = usize::from(CHANNELS);
    let mut levels: Vec<f64> = samples
        .chunks_exact(SNR_BLOCK * channels)
        .map(|block| {
            let power =
                block.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>() / block.len() as f64;
            10.0 * power.log10()
        })
        .filter(|l| l.is_finite())
        .collect();
    if levels.len() < 10 {
        return None;
    }
    levels.sort_by(f64::total_cmp);
    Some(levels[levels.len() * 9 / 10] - levels[levels.len() / 10])
}

/// How hard [`Strength::Auto`] cleans a voice `snr_db` over its noise: [`STRONGEST_DB`] at
/// [`NOISY_SNR_DB`] and under, [`GENTLEST_DB`] at [`CLEAN_SNR_DB`] and over, in proportion in
/// between. Unmeasured (silent, or too short), gentlest: there's nothing to clean.
pub fn auto_limit_db(snr_db: Option<f64>) -> f32 {
    let Some(snr) = snr_db else {
        return GENTLEST_DB;
    };
    let t = ((snr - NOISY_SNR_DB) / (CLEAN_SNR_DB - NOISY_SNR_DB)).clamp(0.0, 1.0) as f32;
    STRONGEST_DB + (GENTLEST_DB - STRONGEST_DB) * t
}
/// How loud a voice is made for the model, and turned back after: it was trained on speech at
/// ordinary levels, and takes a very quiet microphone (peaks 40 dB under full scale) for noise
/// from end to end.
const MODEL_LUFS: f64 = -23.0;
/// ...as long as its peaks stay under this.
const MODEL_PEAK: f32 = 0.9;

/// A voice in mono, to be cleaned, and where to send it back.
struct Job {
    mono: Vec<f32>,
    attenuation_limit_db: f32,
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
            Ok(model) => {
                let mut model = model.clone();
                model.set_atten_lim(job.attenuation_limit_db);
                run(model, job.mono)
            }
            Err(e) => Err(e.clone()),
        };
        let _ = job.reply.send(clean);
    }
}

fn load() -> Result<DfTract, String> {
    let params = RuntimeParams::default_with_ch(1).with_atten_lim(STRONGEST_DB);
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

/// Stereo `samples` of a voice with its background noise turned down by at most
/// `attenuation_limit_db`: just as long, and lined up with them.
pub fn isolate(samples: &[f32], attenuation_limit_db: f32) -> Result<Vec<f32>, String> {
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
    worker()
        .send(Job {
            mono,
            attenuation_limit_db,
            reply,
        })
        .map_err(|_| stopped())?;
    let clean = answer.recv().map_err(|_| stopped())??;
    Ok(clean
        .into_iter()
        .flat_map(|s| std::iter::repeat_n(s / gain, channels))
        .collect())
}

/// What to multiply a voice by to bring it to [`MODEL_LUFS`], short of its peaks going over
/// [`MODEL_PEAK`]; 1 if it's silent.
fn level_gain(samples: &[f32]) -> f32 {
    gain_to(samples, MODEL_LUFS, MODEL_PEAK)
}

/// What to multiply stereo `samples` by to bring them to `lufs`, short of their peaks going over
/// `peak`; 1 if they're digital silence.
fn gain_to(samples: &[f32], lufs: f64, peak: f32) -> f32 {
    let Some(level) = level(samples) else {
        return 1.0;
    };
    let highest = samples.iter().fold(0.0f32, |p, s| p.max(s.abs()));
    let gain = 10f32.powf((lufs - level) as f32 / 20.0);
    gain.min(peak / highest)
}

/// How loud stereo `samples` are: their integrated loudness, or, for a voice too quiet for that
/// (all of it under the -70 LUFS absolute gate), their RMS level in dBFS, which is near enough
/// for turning it up; `None` for digital silence.
fn level(samples: &[f32]) -> Option<f64> {
    mix::loudness(samples).or_else(|| {
        let power = samples.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>()
            / samples.len().max(1) as f64;
        (power > 0.0).then(|| 10.0 * power.log10())
    })
}

/// How loud a [`trial`]'s takes are played: as loud as a clip's Mix is made.
const TRIAL_LUFS: f64 = mix::TARGET_LUFS;
/// ...as long as the loudest take's peaks stay under this.
const TRIAL_PEAK: f32 = 0.89;

/// One recording of a voice, cleaned at every strength settings offers, to hear which is best.
#[derive(Clone, Debug)]
pub struct Trial {
    /// How far the voice is over its noise (see [`snr_db`]).
    pub snr_db: Option<f64>,
    /// The strength [`Strength::Auto`] picks for it.
    pub auto_db: f32,
    /// The recording as it was (`None`), then at each of [`STRENGTHS_DB`]: stereo, all turned
    /// up by one gain, so even a quiet microphone can be heard and they compare fairly.
    pub takes: Vec<(Option<f32>, Vec<f32>)>,
}

/// Cleans stereo `samples` of a voice at every strength (see [`Trial`]).
pub fn trial(samples: &[f32]) -> Result<Trial, String> {
    let snr_db = snr_db(samples);
    let mut takes = vec![(None, samples.to_vec())];
    for db in STRENGTHS_DB {
        takes.push((Some(db), isolate(samples, db)?));
    }
    let peak = takes
        .iter()
        .flat_map(|(_, take)| take.iter())
        .fold(0.0f32, |p, s| p.max(s.abs()));
    // By the recording's own level (see `level`, so a voice too quiet to measure is turned up too),
    // short of the loudest take clipping.
    let gain = level(samples).map_or(1.0, |l| 10f32.powf((TRIAL_LUFS - l) as f32 / 20.0));
    let gain = gain.min(TRIAL_PEAK / peak.max(f32::EPSILON));
    for (_, take) in &mut takes {
        for s in take.iter_mut() {
            *s *= gain;
        }
    }
    Ok(Trial {
        snr_db,
        auto_db: auto_limit_db(snr_db),
        takes,
    })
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
        let clean = isolate(&noisy, STRONGEST_DB).unwrap();
        assert_eq!(clean.len(), noisy.len());
        assert!(clean.as_chunks::<2>().0.iter().all(|f| f[0] == f[1]));
    }

    #[test]
    fn takes_out_hiss_on_its_own() {
        let noisy = hiss(3.0, 0.02);
        let clean = isolate(&noisy, STRONGEST_DB).unwrap();
        // Past the first half second, while it learns what the noise is.
        let settled = SAMPLE_RATE as usize;
        let drop = rms_db(&noisy[settled..]) - rms_db(&clean[settled..]);
        assert!(drop > 20.0, "hiss only down {drop:.1} dB");
        // But not by more than the limit, and a little.
        assert!(drop < f64::from(STRONGEST_DB) + 3.0, "down {drop:.1} dB");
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
        let clean = isolate(&noisy, STRONGEST_DB).unwrap();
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
        // for noise from end to end. So does one 80 dB quieter, under the loudness meter's
        // -70 LUFS gate.
        let noisy: Vec<f32> = speech(3.0, 0.1)
            .iter()
            .zip(hiss(3.0, 0.003))
            .map(|(a, b)| a + b)
            .collect();
        let quiet: Vec<f32> = noisy.iter().map(|s| s * 0.01).collect();
        let (loud, quiet) = (
            isolate(&noisy, STRONGEST_DB).unwrap(),
            isolate(&quiet, STRONGEST_DB).unwrap(),
        );
        let settled = SAMPLE_RATE as usize;
        let apart = rms_db(&loud[settled..]) - rms_db(&quiet[settled..]);
        assert!((apart - 40.0).abs() < 0.5, "{apart:.2} dB apart");

        let faint: Vec<f32> = noisy.iter().map(|s| s * 0.0001).collect();
        assert_eq!(mix::loudness(&faint), None);
        let faint = isolate(&faint, STRONGEST_DB).unwrap();
        let apart = rms_db(&loud[settled..]) - rms_db(&faint[settled..]);
        assert!((apart - 80.0).abs() < 0.5, "{apart:.2} dB apart");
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
        isolate(&[], STRONGEST_DB).unwrap();
        let loaded_in = loading.elapsed();
        let started = std::time::Instant::now();
        isolate(&noisy, STRONGEST_DB).unwrap();
        let took = started.elapsed();
        println!(
            "model loaded in {loaded_in:?}; 120s isolated in {took:?} (real-time factor {:.3})",
            took.as_secs_f64() / 120.0
        );
    }

    #[test]
    fn turns_noise_down_no_further_than_the_limit() {
        let noisy = hiss(3.0, 0.02);
        let settled = SAMPLE_RATE as usize;
        let drop = |limit| {
            let clean = isolate(&noisy, limit).unwrap();
            rms_db(&noisy[settled..]) - rms_db(&clean[settled..])
        };
        let gentle = drop(GENTLEST_DB);
        assert!(
            (gentle - f64::from(GENTLEST_DB)).abs() < 1.5,
            "{gentle:.1} dB"
        );
        assert!(drop(12.0) > gentle + 4.0);
    }

    #[test]
    fn measures_how_far_a_voice_is_over_its_noise() {
        // Syllables at -20 dBFS over hiss 40 dB under: about 40 dB apart.
        let noisy: Vec<f32> = speech(4.0, 0.1)
            .iter()
            .zip(hiss(4.0, 0.001))
            .map(|(a, b)| a + b)
            .collect();
        let snr = snr_db(&noisy).unwrap();
        assert!((30.0..50.0).contains(&snr), "{snr:.1} dB");
        // Hiss on its own: nothing over the noise.
        assert!(snr_db(&hiss(4.0, 0.01)).unwrap() < 6.0);
        assert_eq!(snr_db(&[]), None);
        assert_eq!(snr_db(&vec![0.0; SAMPLE_RATE as usize * 2]), None);
    }

    #[test]
    fn cleans_a_noisier_voice_harder() {
        assert_eq!(auto_limit_db(Some(10.0)), STRONGEST_DB);
        assert_eq!(auto_limit_db(Some(NOISY_SNR_DB)), STRONGEST_DB);
        assert_eq!(auto_limit_db(Some(CLEAN_SNR_DB)), GENTLEST_DB);
        assert_eq!(auto_limit_db(Some(60.0)), GENTLEST_DB);
        let middle = auto_limit_db(Some((NOISY_SNR_DB + CLEAN_SNR_DB) / 2.0));
        assert!((middle - (STRONGEST_DB + GENTLEST_DB) / 2.0).abs() < 1e-4);
        assert_eq!(auto_limit_db(None), GENTLEST_DB);
        assert_eq!(Strength::Fixed(12.0).limit_db(&[]), 12.0);
        assert_eq!(Strength::Auto.limit_db(&hiss(2.0, 0.01)), STRONGEST_DB);
    }

    #[test]
    fn tries_a_voice_at_every_strength() {
        let noisy: Vec<f32> = speech(3.0, 0.002)
            .iter()
            .zip(hiss(3.0, 0.0001))
            .map(|(a, b)| a + b)
            .collect();
        let trial = trial(&noisy).unwrap();
        let strengths: Vec<Option<f32>> = trial.takes.iter().map(|(db, _)| *db).collect();
        assert_eq!(
            strengths,
            [None, Some(30.0), Some(18.0), Some(12.0), Some(6.0)]
        );
        assert_eq!(trial.auto_db, auto_limit_db(trial.snr_db));
        // A quiet voice is turned up to be heard, the same for every take, and not clipped.
        let original = &trial.takes[0].1;
        let gain_db = rms_db(original) - rms_db(&noisy);
        assert!(gain_db > 20.0, "turned up {gain_db:.1} dB");
        assert!(trial.takes.iter().all(|(_, take)| take.len() == noisy.len()
            && take.iter().all(|s| s.abs() <= TRIAL_PEAK + 1e-6)));
        // The strongest take has the least noise left in it.
        let settled = SAMPLE_RATE as usize;
        assert!(rms_db(&trial.takes[1].1[settled..]) < rms_db(&trial.takes[4].1[settled..]));

        // A voice too quiet for the loudness meter is turned up about the same: by its RMS
        // level, which counts the gaps between words, so within a few dB.
        let faint: Vec<f32> = noisy.iter().map(|s| s * 0.01).collect();
        assert_eq!(mix::loudness(&faint), None);
        let faint_trial = super::trial(&faint).unwrap();
        let apart = rms_db(&trial.takes[0].1) - rms_db(&faint_trial.takes[0].1);
        assert!(apart.abs() < 3.0, "{apart:.2} dB apart");
    }

    #[test]
    fn leaves_silence_silent() {
        let silent = vec![0.0; SAMPLE_RATE as usize * 2];
        assert!(
            isolate(&silent, STRONGEST_DB)
                .unwrap()
                .iter()
                .all(|s| *s == 0.0)
        );
        assert!(isolate(&[], STRONGEST_DB).unwrap().is_empty());
    }
}
