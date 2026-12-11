//! Makes a Gemini proxy of a recording, and its thumbnail, as the app does before uploading it.
//!
//! cargo run -p clipper-capture --example proxy -- <in.mp4> <out.mp4> [video kbps]

use std::sync::atomic::AtomicBool;

use clipper_capture::proxy::{ProxySpec, ThumbnailSpec, make};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (input, output, kbps) = match args.as_slice() {
        [input, output] => (input, output, 400),
        [input, output, kbps] => (input, output, kbps.parse().expect("a bitrate in kbps")),
        _ => {
            eprintln!("usage: proxy <in.mp4> <out.mp4> [video kbps]");
            std::process::exit(2);
        }
    };
    let spec = ProxySpec {
        max_width: 854,
        max_height: 480,
        fps: 4,
        gop: 8,
        video_kbps: kbps,
        max_video_kbps: kbps * 3 / 2,
        max_bytes: 18 * 1024 * 1024,
        audio_kbps: 64,
        version: 1,
    };
    let thumbnail = ThumbnailSpec {
        at_sec: 1.0,
        max_width: 1280,
    };
    let started = std::time::Instant::now();
    match make(
        input.as_ref(),
        output.as_ref(),
        &spec,
        thumbnail,
        &AtomicBool::new(false),
    ) {
        Ok(proxy) => {
            let jpeg = std::path::Path::new(output).with_extension("jpg");
            std::fs::write(&jpeg, &proxy.thumbnail).expect("write the thumbnail");
            println!(
                "{}x{}, {} frames, {:.2}s, {} bytes, audio: {} in {:?}",
                proxy.size.0,
                proxy.size.1,
                proxy.frames,
                proxy.duration_sec,
                proxy.bytes,
                proxy.has_audio,
                started.elapsed()
            );
        }
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}
