//! Captures a window in-process for a while and reports what came in and what would be encoded,
//! without encoding anything:
//!
//! cargo run -p clipper-capture --example capture-frames -- <seconds> --window <title> [--fps 60]
//!
//! Set CLIPPER_ADAPTER to part of a GPU's name to capture on that GPU instead of the monitor's.

use std::collections::BTreeMap;
use std::time::Duration;

use clipper_capture::video::capture::WindowCapture;
use clipper_capture::video::pacer::{Fill, Pacer};
use clipper_capture::{Timestamp, d3d, list_windows, window_minimized};

#[derive(Default)]
struct Counts {
    received: u32,
    frames: u32,
    skipped: u32,
    repeats: u32,
    cards: u32,
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let seconds: u64 = args.first().and_then(|s| s.parse().ok()).unwrap_or(10);
    let mut title = None;
    let mut fps = 60;
    let mut rest = args.iter().skip(1);
    while let Some(arg) = rest.next() {
        match arg.as_str() {
            "--window" => title = rest.next().cloned(),
            "--fps" => fps = rest.next().and_then(|s| s.parse().ok()).expect("--fps <n>"),
            other => panic!("unknown option {other:?}"),
        }
    }
    let title = title.expect("--window <title> is required");
    let window = list_windows()
        .into_iter()
        .find(|w| w.title.contains(title.as_str()))
        .unwrap_or_else(|| panic!("no window titled like {title:?}"));

    let gpu = d3d::device_for_window(window.hwnd).expect("no Direct3D device");
    println!("capturing {:?} on {}", window.title, gpu.adapter);
    let mut capture = WindowCapture::start(&gpu, window.hwnd, fps).expect("couldn't capture");
    println!("size {:?}", capture.size());

    let start = Timestamp::now();
    let end = start + Duration::from_secs(seconds);
    let mut pacer = Pacer::new(fps, start);
    let (mut total, mut second) = (Counts::default(), Counts::default());
    let mut next_report = start + Duration::from_secs(1);
    // Time between frames sent to the encoder, rounded to the millisecond, and how late frames
    // reach this thread after being captured.
    let mut intervals: BTreeMap<i64, u32> = BTreeMap::new();
    let mut latency_ms: Vec<f64> = Vec::new();
    let mut last_sent: Option<Timestamp> = None;
    let mut restarts = 0;

    let mut send = |at: Timestamp, counts: &mut [&mut Counts; 2], what: &dyn Fn(&mut Counts)| {
        for c in counts.iter_mut() {
            what(c);
        }
        if let Some(last) = last_sent {
            let ms = ((at.0 - last.0) as f64 / 10_000.0).round() as i64;
            *intervals.entry(ms).or_default() += 1;
        }
        last_sent = Some(at);
    };

    loop {
        let now = Timestamp::now();
        if now >= end {
            break;
        }
        capture
            .wait(Some(pacer.deadline().min(end)))
            .expect("couldn't wait");
        if let Some(frame) = capture.take_frame().expect("couldn't take a frame") {
            total.received += 1;
            second.received += 1;
            latency_ms.push(Timestamp::now().0.saturating_sub(frame.pts.0) as f64 / 10_000.0);
            match pacer.frame(frame.pts) {
                Some(at) => send(at, &mut [&mut total, &mut second], &|c| c.frames += 1),
                None => {
                    total.skipped += 1;
                    second.skipped += 1;
                }
            }
        }
        if capture.closed() {
            println!("the window closed");
            break;
        }
        let now = Timestamp::now();
        let minimized = window_minimized(window.hwnd);
        if let Some((fill, at)) = pacer.fill(now, minimized) {
            match fill {
                Fill::Repeat => send(at, &mut [&mut total, &mut second], &|c| c.repeats += 1),
                Fill::Card => send(at, &mut [&mut total, &mut second], &|c| c.cards += 1),
            }
        }
        if pacer.stalled(now, minimized) {
            println!("no frames for a while: capturing again");
            drop(capture);
            capture = WindowCapture::start(&gpu, window.hwnd, fps).expect("couldn't capture");
            pacer.restarted(now);
            restarts += 1;
        }
        if now >= next_report {
            println!(
                "{:>3}s  received {:>3}  sent {:>3} frames, {:>3} repeats, {:>3} cards, skipped {}{}",
                now.since(start).as_secs(),
                second.received,
                second.frames,
                second.repeats,
                second.cards,
                second.skipped,
                if minimized { "  (minimized)" } else { "" },
            );
            second = Counts::default();
            next_report = next_report + Duration::from_secs(1);
        }
    }

    println!(
        "\ntotal: received {}, sent {} frames + {} repeats + {} cards, skipped {}, \
         window resized {} times, capture restarted {} times",
        total.received,
        total.frames,
        total.repeats,
        total.cards,
        total.skipped,
        capture.resizes(),
        restarts
    );
    let sent: u32 = intervals.values().sum();
    println!("time between sent frames (ms: count):");
    for (ms, n) in &intervals {
        if *n * 200 >= sent || *ms > 40 {
            println!("  {ms:>4}: {n}");
        }
    }
    latency_ms.sort_by(f64::total_cmp);
    if !latency_ms.is_empty() {
        let at = |p: f64| latency_ms[((latency_ms.len() - 1) as f64 * p) as usize];
        println!(
            "capture to here: median {:.1}ms, 99th percentile {:.1}ms",
            at(0.5),
            at(0.99)
        );
    }
}
