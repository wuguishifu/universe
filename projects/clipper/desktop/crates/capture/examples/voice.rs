//! Remakes a Mix from raw tracks with and without voice isolation, to hear the difference:
//!
//! cargo run -p clipper-capture --release --example voice -- <out dir> <track.f32>... --voice <mic.f32>
//!
//! Each track is 48 kHz stereo `f32` (little-endian), all the same length, e.g. from a saved clip:
//! `ffmpeg -i clip.mp4 -map 0:a:3 -f f32le -ar 48000 -ac 2 mic.f32`. Writes the voice cleaned,
//! and the Mix balanced ("Normalize volume" on) without and with voice isolation, in the same
//! format: `ffplay -f f32le -ar 48000 -ch_layout stereo <file>` plays one.

use std::path::Path;
use std::time::Instant;

use clipper_capture::{mix, voice};

fn read(path: &str) -> Vec<f32> {
    let bytes = std::fs::read(path).unwrap_or_else(|e| panic!("couldn't read {path}: {e}"));
    bytes
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b))
        .collect()
}

fn write(dir: &Path, name: &str, samples: &[f32]) {
    let bytes: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
    let path = dir.join(name);
    std::fs::write(&path, bytes).unwrap_or_else(|e| panic!("couldn't write {path:?}: {e}"));
    println!("wrote {}", path.display());
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let usage = "usage: voice <out dir> <track.f32>... --voice <mic.f32>";
    let dir = Path::new(args.first().expect(usage));
    let mut sources = Vec::new();
    let mut voices = Vec::new();
    let mut rest = args[1..].iter();
    while let Some(arg) = rest.next() {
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
    std::fs::create_dir_all(dir).expect("couldn't make the out dir");

    let (before, loudness, gain_db, levels) = mix::mix_samples(&sources, 0, true, &voices);
    println!("without: mix {loudness:?} LUFS, {gain_db:+.1} dB; sources {levels:?}");
    write(dir, "mix-without.f32", &before);

    let mut isolated = sources.clone();
    for (samples, _) in isolated.iter_mut().zip(&voices).filter(|(_, v)| **v) {
        let started = Instant::now();
        *samples = voice::isolate(samples).expect("couldn't isolate the voice");
        let seconds = samples.len() as f64 / 2.0 / 48_000.0;
        let took = started.elapsed();
        println!(
            "isolated {seconds:.1}s of voice in {took:?} (real-time factor {:.3}, with loading)",
            took.as_secs_f64() / seconds
        );
        write(dir, "voice-isolated.f32", samples);
    }
    let (after, loudness, gain_db, levels) = mix::mix_samples(&isolated, 0, true, &voices);
    println!("with: mix {loudness:?} LUFS, {gain_db:+.1} dB; sources {levels:?}");
    write(dir, "mix-with.f32", &after);
}
