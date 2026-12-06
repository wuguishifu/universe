//! Records a window in-process into in-memory replay buffers, and writes the last of it as an
//! MP4:
//!
//! cargo run -p clipper-capture --example record-video -- <seconds> --window <title> <out.mp4>
//!     [--desktop] [--mic] [--fps 60] [--bitrate 30] [--keep <seconds>]
//!
//! `--desktop` and `--mic` add an audio track of everything the speakers play and of the default
//! microphone. `--bitrate` is in Mbps; `--keep` is how much the buffers hold (all of it by
//! default). While
//! minimized, a black frame stands in for the "not in focus" card for now. Set CLIPPER_ADAPTER to
//! part of a GPU's name to record on that GPU instead of the monitor's.

use std::fs::File;
use std::io::BufWriter;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use clipper_capture::audio::{self, AudioSource, Levels, TrackStates};
use clipper_capture::audio_encode::AacSink;
use clipper_capture::mux::{AudioTrack, VideoTrack, write_mp4};
use clipper_capture::video::capture::WindowCapture;
use clipper_capture::video::convert::{Converter, output_size};
use clipper_capture::video::encode::{EncodedFrame, EncoderConfig, MfEncoder, VideoEncoder};
use clipper_capture::video::pacer::{Fill, Pacer};
use clipper_capture::{
    Packet, ReplayBuffer, Timestamp, client_area, d3d, list_windows, window_minimized,
};
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext,
};

fn main() {
    // Physical pixels, as the app has, so the window's client area is found right.
    let _ = unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    let args: Vec<String> = std::env::args().skip(1).collect();
    let seconds: u64 = args.first().and_then(|s| s.parse().ok()).unwrap_or(10);
    let (mut title, mut out, mut keep) = (None, None, None);
    let (mut fps, mut mbps) = (60, 30);
    let mut sources = Vec::new();
    let mut rest = args.iter().skip(1);
    while let Some(arg) = rest.next() {
        match arg.as_str() {
            "--window" => title = rest.next().cloned(),
            "--fps" => fps = rest.next().and_then(|s| s.parse().ok()).expect("--fps <n>"),
            "--bitrate" => {
                mbps = rest
                    .next()
                    .and_then(|s| s.parse().ok())
                    .expect("--bitrate <n>")
            }
            "--keep" => keep = rest.next().and_then(|s| s.parse().ok()),
            "--desktop" => sources.push(AudioSource::Desktop),
            "--mic" => sources.push(AudioSource::Microphone { device: None }),
            path if out.is_none() && !path.starts_with("--") => out = Some(path.to_owned()),
            other => panic!("unknown option {other:?}"),
        }
    }
    let title = title.expect("--window <title> is required");
    let out = out.expect("an output file is required");
    let window = list_windows()
        .into_iter()
        .find(|w| w.title.contains(title.as_str()))
        .unwrap_or_else(|| panic!("no window titled like {title:?}"));

    let gpu = d3d::device_for_window(window.hwnd).expect("no Direct3D device");
    let mut capture = WindowCapture::start(&gpu, window.hwnd, fps).expect("couldn't capture");
    let input = capture.size();
    // The window's client area, without its title bar and borders.
    let area = client_area(window.hwnd)
        .map(|a| ((a.right - a.left) as u32, (a.bottom - a.top) as u32))
        .unwrap_or(input);
    let size = output_size(area.0, area.1);
    let mut converter = Converter::new(&gpu, size, input).expect("no converter");
    let mut encoder = MfEncoder::new(
        &gpu,
        EncoderConfig {
            size,
            fps,
            bitrate: mbps * 1_000_000,
            keyframe_interval: Duration::from_secs(1),
        },
    )
    .expect("no encoder");
    println!(
        "recording {:?} at {}x{} on {}, with {}",
        window.title,
        size.0,
        size.1,
        gpu.adapter,
        encoder.name()
    );

    let window_length = Duration::from_secs(keep.unwrap_or(seconds + 10));
    let mut buffer = ReplayBuffer::new(window_length);

    // Audio, on its own thread, into a buffer per source.
    let audio_buffers = Arc::new(Mutex::new(
        sources
            .iter()
            .map(|_| ReplayBuffer::new(window_length))
            .collect::<Vec<_>>(),
    ));
    let stop_audio = Arc::new(AtomicBool::new(false));
    let mut sink = AacSink::new(audio_buffers.clone()).expect("no AAC encoder");
    let audio_configs = sink.specific_configs();
    let audio_thread = (!sources.is_empty()).then(|| {
        let (sources, stop) = (sources.clone(), stop_audio.clone());
        std::thread::spawn(move || {
            let result = audio::capture(
                &sources,
                &mut sink,
                stop,
                Levels::default(),
                TrackStates::default(),
            )
            .and_then(|()| sink.finish());
            // Said as it happens; the video keeps recording, and the file keeps the audio
            // encoded until then.
            if let Err(e) = &result {
                println!("audio stopped: {e}");
            }
        })
    });
    let keep_frames = |frames: Vec<EncodedFrame>, buffer: &mut ReplayBuffer| {
        for f in frames {
            buffer.push(Packet {
                pts: f.pts,
                keyframe: f.keyframe,
                data: Arc::from(f.data),
            });
        }
    };

    let start = Timestamp::now();
    let end = start + Duration::from_secs(seconds);
    let mut pacer = Pacer::new(fps, start);
    let mut last = None;
    let (mut frames, mut repeats, mut cards, mut restarts) = (0u32, 0u32, 0u32, 0u32);
    // How long each frame took this thread to convert and hand to the encoder.
    let mut busy_ms: Vec<f64> = Vec::new();

    loop {
        let now = Timestamp::now();
        if now >= end || capture.closed() {
            break;
        }
        capture
            .wait(Some(pacer.deadline().min(end)))
            .expect("couldn't wait");
        if let Some(frame) = capture.take_frame().expect("couldn't take a frame")
            && let Some(at) = pacer.frame(frame.pts)
        {
            let began = Instant::now();
            let texture = converter
                .convert(&frame.texture, frame.area)
                .expect("couldn't convert");
            let encoded = encoder.encode(&texture, at).expect("couldn't encode");
            busy_ms.push(began.elapsed().as_secs_f64() * 1000.0);
            keep_frames(encoded, &mut buffer);
            last = Some(texture);
            frames += 1;
        }
        let now = Timestamp::now();
        let minimized = window_minimized(window.hwnd);
        if let Some((fill, at)) = pacer.fill(now, minimized) {
            let texture = match (fill, &last) {
                (Fill::Repeat, Some(texture)) => {
                    repeats += 1;
                    texture.clone()
                }
                _ => {
                    cards += 1;
                    converter.blank()
                }
            };
            let encoded = encoder.encode(&texture, at).expect("couldn't encode");
            keep_frames(encoded, &mut buffer);
        }
        if pacer.stalled(now, minimized) {
            println!("no frames for a while: capturing again");
            drop(capture);
            capture = WindowCapture::start(&gpu, window.hwnd, fps).expect("couldn't capture");
            pacer.restarted(now);
            restarts += 1;
        }
    }
    let rest = encoder.finish().expect("couldn't finish encoding");
    keep_frames(rest, &mut buffer);
    stop_audio.store(true, Ordering::Relaxed);
    if let Some(thread) = audio_thread
        && thread.join().is_err()
    {
        println!("audio stopped: its thread panicked");
    }
    let audio_buffers = audio_buffers.lock().unwrap();
    let audio_packets: Vec<_> = audio_buffers.iter().map(|b| b.last(b.window())).collect();

    let clip = buffer.last(buffer.window());
    let bytes: usize = clip.iter().map(|p| p.data.len()).sum();
    println!(
        "sent {frames} frames + {repeats} repeats + {cards} blank, capture restarted {restarts} \
         times; buffer holds {} frames, {:.1}s, {:.1} MB",
        clip.len(),
        buffer.span().as_secs_f64(),
        bytes as f64 / 1e6
    );
    busy_ms.sort_by(f64::total_cmp);
    if !busy_ms.is_empty() {
        let at = |p: f64| busy_ms[((busy_ms.len() - 1) as f64 * p) as usize];
        println!(
            "convert + encode per frame: median {:.2}ms, 99th percentile {:.2}ms",
            at(0.5),
            at(0.99)
        );
    }

    let mut file = BufWriter::new(File::create(&out).expect("couldn't create the file"));
    write_mp4(
        &mut file,
        &VideoTrack {
            size,
            frames: &clip,
            last_duration: Duration::from_secs(1) / fps,
        },
        &sources
            .iter()
            .zip(&audio_configs)
            .zip(&audio_packets)
            .map(|((source, config), packets)| AudioTrack {
                title: source.title(),
                config,
                packets,
            })
            .collect::<Vec<_>>(),
    )
    .expect("couldn't write the MP4");
    println!("wrote {out}");
}
