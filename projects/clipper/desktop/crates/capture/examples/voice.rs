//! Remakes a Mix from raw tracks without voice isolation and with it at a few strengths, to
//! hear the difference:
//!
//! cargo run -p clipper-capture --release --example voice -- <out dir> <track.f32>... --voice <mic.f32> [--limits 30,18,12]
//!
//! Each track is 48 kHz stereo `f32` (little-endian), all the same length, e.g. from a saved clip:
//! `ffmpeg -i clip.mp4 -map 0:a:3 -f f32le -ar 48000 -ac 2 mic.f32`. `--limits` are the most
//! noise is turned down by, in dB (default: the strengths settings offers). Writes WAVs: the Mix balanced
//! ("Normalize volume" on) without isolation and at each limit, and the voice on its own the same
//! ways, all turned up by one gain so a quiet microphone can be heard and compared.

use std::path::Path;
use std::time::Instant;

use clipper_capture::{mix, voice};

const SAMPLE_RATE: u32 = 48_000;

fn read(path: &str) -> Vec<f32> {
    let bytes = std::fs::read(path).unwrap_or_else(|e| panic!("couldn't read {path}: {e}"));
    bytes
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b))
        .collect()
}

/// Stereo `samples` as a 32-bit float WAV.
fn write(dir: &Path, name: &str, samples: &[f32]) {
    let data = u32::try_from(samples.len() * 4).expect("under 4 GB");
    let mut bytes = Vec::with_capacity(44 + samples.len() * 4);
    bytes.extend(b"RIFF");
    bytes.extend((36 + data).to_le_bytes());
    bytes.extend(b"WAVEfmt ");
    bytes.extend(16u32.to_le_bytes());
    bytes.extend(3u16.to_le_bytes()); // IEEE float
    bytes.extend(2u16.to_le_bytes());
    bytes.extend(SAMPLE_RATE.to_le_bytes());
    bytes.extend((SAMPLE_RATE * 8).to_le_bytes());
    bytes.extend(8u16.to_le_bytes());
    bytes.extend(32u16.to_le_bytes());
    bytes.extend(b"data");
    bytes.extend(data.to_le_bytes());
    bytes.extend(samples.iter().flat_map(|s| s.to_le_bytes()));
    let path = dir.join(name);
    std::fs::write(&path, bytes).unwrap_or_else(|e| panic!("couldn't write {path:?}: {e}"));
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let usage = "usage: voice <out dir> <track.f32>... --voice <mic.f32> [--limits 30,18,12]";
    let dir = Path::new(args.first().expect(usage));
    let mut sources = Vec::new();
    let mut voices = Vec::new();
    let mut limits = voice::STRENGTHS_DB.to_vec();
    let mut rest = args[1..].iter();
    while let Some(arg) = rest.next() {
        if arg == "--limits" {
            limits = rest
                .next()
                .expect(usage)
                .split(',')
                .map(|l| l.trim().parse().expect("limits are numbers of dB"))
                .collect();
            continue;
        }
        let voice = arg == "--voice";
        let path = if voice {
            rest.next().expect(usage)
        } else {
            arg
        };
        sources.push(read(path));
        voices.push(voice);
    }
    let shortest = sources.iter().map(Vec::len).min().expect(usage);
    for s in &mut sources {
        s.truncate(shortest);
    }
    let voice_index = voices.iter().position(|v| *v).expect(usage);
    std::fs::create_dir_all(dir).expect("couldn't make the out dir");
    let snr = voice::snr_db(&sources[voice_index]);
    println!(
        "voice {snr:.1?} dB over its noise: auto cleans at {:.1} dB",
        voice::auto_limit_db(snr)
    );

    // The voice-only files are turned up as far as the loudest of them can go without clipping.
    let mut takes = vec![("off".to_string(), sources[voice_index].clone())];
    for limit in &limits {
        let started = Instant::now();
        let clean = voice::isolate(&sources[voice_index], *limit).expect("couldn't isolate");
        println!(
            "{limit} dB: isolated {:.1}s in {:?}",
            shortest as f64 / 2.0 / f64::from(SAMPLE_RATE),
            started.elapsed()
        );
        takes.push((format!("{limit}dB"), clean));
    }
    let peak = takes
        .iter()
        .flat_map(|(_, s)| s.iter())
        .fold(0.0f32, |p, s| p.max(s.abs()));
    let listen = 0.89 / peak.max(1e-6);
    println!(
        "voice files turned up {:+.1} dB",
        20.0 * f64::from(listen).log10()
    );

    for (name, take) in takes {
        let mut inputs = sources.clone();
        inputs[voice_index] = take;
        let (mixed, loudness, gain_db, levels) = mix::mix_samples(&inputs, 0, true, &voices);
        let voice_level = &levels[voice_index];
        println!(
            "{name}: voice {:?} LUFS, {:+.1} dB in the mix; mix {loudness:?} LUFS, {gain_db:+.1} dB",
            voice_level.loudness, voice_level.gain_db
        );
        write(dir, &format!("mix-{name}.wav"), &mixed);
        let loud: Vec<f32> = inputs[voice_index].iter().map(|s| s * listen).collect();
        write(dir, &format!("voice-{name}.wav"), &loud);
    }
    println!("wrote {}", dir.display());
}
