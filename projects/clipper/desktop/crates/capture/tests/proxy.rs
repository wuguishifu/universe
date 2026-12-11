//! Proxies made on this PC against the ones clipper-service makes with FFmpeg, from recordings
//! FFmpeg makes here: each frame shows the time it was made at as a row of black and white
//! blocks (bit k of the time in centiseconds in the k-th block from the left), with a clock
//! drawn under it to look at, and the audio is a tone switched on and off at uneven times, so
//! the two proxies' sound can be lined up.
//!
//! Needs FFmpeg: on the PATH, in CLIPPER_FFMPEG (its `bin` folder), or where it's installed on
//! the dev machine. Without it, these say so and pass.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::AtomicBool;

use clipper_capture::proxy::{self, Decode, ProxyError, ProxySpec, ThumbnailSpec};

const KNOWN_FFMPEG: &str = "C:/Program Files/CLI/ffmpeg-9.0.1-full_build/bin";
/// clipper-contracts' PROXY.maxBytes.
const MAX_BYTES: f64 = 18.0 * 1024.0 * 1024.0;
/// How far apart, in centiseconds, the times the two proxies show at once can be: one of the
/// recording's frames (3.3 cs), well under one of the proxy's (25 cs), so picking the
/// neighbouring proxy frame fails.
const FRAME_TOLERANCE_CS: i64 = 4;
const RATE: usize = 48_000;

fn ffmpeg_dir() -> Option<PathBuf> {
    let candidates = std::env::var_os("CLIPPER_FFMPEG")
        .map(PathBuf::from)
        .into_iter()
        .chain([PathBuf::new(), PathBuf::from(KNOWN_FFMPEG)]);
    for dir in candidates {
        let works = Command::new(dir.join("ffmpeg"))
            .arg("-version")
            .output()
            .is_ok_and(|o| o.status.success());
        if works {
            return Some(dir);
        }
    }
    None
}

struct Tools {
    dir: PathBuf,
    work: PathBuf,
}

impl Tools {
    fn new(name: &str) -> Option<Self> {
        let Some(dir) = ffmpeg_dir() else {
            eprintln!("FFmpeg isn't installed: skipping {name}");
            return None;
        };
        let work =
            std::env::temp_dir().join(format!("clipper-proxy-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&work);
        std::fs::create_dir_all(&work).unwrap();
        Some(Self { dir, work })
    }

    fn path(&self, name: &str) -> PathBuf {
        self.work.join(name)
    }

    fn run(&self, tool: &str, args: &[&str]) -> Vec<u8> {
        let output = Command::new(self.dir.join(tool))
            .args(args)
            .output()
            .unwrap_or_else(|e| panic!("couldn't run {tool}: {e}"));
        assert!(
            output.status.success(),
            "{tool} {args:?} failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        output.stdout
    }

    fn ffmpeg(&self, args: &[&str]) {
        let mut all = vec!["-v", "error", "-y"];
        all.extend_from_slice(args);
        self.run("ffmpeg", &all);
    }

    fn probe(&self, path: &Path, entries: &str) -> Vec<String> {
        let out = self.run(
            "ffprobe",
            &[
                "-v",
                "error",
                "-show_entries",
                entries,
                "-of",
                "csv=p=0",
                path.to_str().unwrap(),
            ],
        );
        String::from_utf8_lossy(&out)
            .lines()
            .map(str::to_owned)
            .filter(|l| !l.is_empty())
            .collect()
    }

    /// A recording `seconds` long: 1280x720 video at about 30 fps with its timestamps a little
    /// uneven (as Windows.Graphics.Capture's are), and `audio` as FFmpeg inputs, one track each.
    fn recording(&self, name: &str, seconds: f64, audio: &[&str], extra: &[&str]) -> PathBuf {
        let font = "C\\\\:/Windows/Fonts/arial.ttf";
        let video = format!(
            "color=c=gray:size=1280x720:rate=30:d={seconds},\
             geq=lum='if(lt(Y\\,240)\\,255*mod(floor(floor(T*100+0.5)/pow(2\\,floor(X*16/W)))\\,2)\\,lum(X\\,Y))':cb=128:cr=128,\
             drawtext=fontfile={font}:text='%{{pts\\:hms}} %{{n}}':fontsize=60:x=20:y=400:fontcolor=white:box=1:boxcolor=black,\
             setpts='(N/30+0.006*sin(N*1.7))/TB'"
        );
        let out = self.path(name);
        let mut args: Vec<String> = vec!["-f".into(), "lavfi".into(), "-i".into(), video];
        for source in audio {
            args.extend(["-f".into(), "lavfi".into(), "-i".into(), (*source).into()]);
        }
        args.extend(["-map".into(), "0:v".into()]);
        for i in 0..audio.len() {
            args.extend(["-map".into(), format!("{}:a", i + 1)]);
        }
        args.extend(
            [
                "-t",
                &seconds.to_string(),
                "-fps_mode",
                "vfr",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-ac",
                "2",
            ]
            .map(String::from),
        );
        args.extend(extra.iter().map(|s| (*s).to_owned()));
        args.push(out.to_str().unwrap().to_owned());
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        self.ffmpeg(&args);
        out
    }

    /// clipper-service's proxy (`proxyRequest`), with libx264 for macOS's VideoToolbox.
    fn ffmpeg_proxy(&self, original: &Path, spec: &ProxySpec) -> PathBuf {
        let out = original.with_extension("ffmpeg-proxy.mp4");
        let scale = format!(
            "scale=w='min(iw,{})':h='min(ih,{})':force_original_aspect_ratio=decrease:force_divisible_by=2",
            spec.max_width, spec.max_height
        );
        self.ffmpeg(&[
            "-i",
            original.to_str().unwrap(),
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-vf",
            &format!("fps={},{scale},format=yuv420p", spec.fps),
            "-c:v",
            "libx264",
            "-b:v",
            &format!("{}k", spec.video_kbps),
            "-profile:v",
            "main",
            "-maxrate",
            &format!("{}k", spec.max_video_kbps),
            "-bufsize",
            &format!("{}k", spec.video_kbps * 3),
            "-g",
            &spec.gop.to_string(),
            "-c:a",
            "aac",
            "-b:a",
            &format!("{}k", spec.audio_kbps),
            "-ac",
            "1",
            "-sn",
            "-dn",
            "-map_metadata",
            "-1",
            "-movflags",
            "+faststart",
            out.to_str().unwrap(),
        ]);
        out
    }

    /// The proxy's frames, decoded: their times and pictures (luma).
    fn frames(&self, proxy: &Path, size: (usize, usize)) -> Vec<(f64, Vec<u8>)> {
        let listed = self.run(
            "ffprobe",
            &[
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "frame=best_effort_timestamp_time",
                "-of",
                "csv=p=0",
                proxy.to_str().unwrap(),
            ],
        );
        let times: Vec<f64> = String::from_utf8_lossy(&listed)
            .lines()
            .filter(|l| !l.is_empty())
            .map(|t| t.trim_end_matches(',').parse().unwrap())
            .collect();
        let gray = self.run(
            "ffmpeg",
            &[
                "-v",
                "error",
                "-i",
                proxy.to_str().unwrap(),
                "-map",
                "0:v:0",
                "-fps_mode",
                "passthrough",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "gray",
                "-",
            ],
        );
        let (w, h) = size;
        assert_eq!(gray.len(), w * h * times.len(), "one picture a frame");
        gray.chunks(w * h)
            .zip(&times)
            .map(|(picture, &time)| (time, picture.to_vec()))
            .collect()
    }

    /// The proxy's first audio track as 48 kHz mono from its start (silence before the track
    /// starts), or nothing if it has none.
    fn audio(&self, proxy: &Path) -> Vec<f32> {
        if self
            .probe(proxy, "stream=codec_type")
            .iter()
            .all(|t| t != "audio")
        {
            return Vec::new();
        }
        let raw = self.run(
            "ffmpeg",
            &[
                "-v",
                "error",
                "-i",
                proxy.to_str().unwrap(),
                "-map",
                "0:a:0",
                "-af",
                "aresample=async=1:first_pts=0",
                "-ac",
                "1",
                "-ar",
                &RATE.to_string(),
                "-f",
                "f32le",
                "-",
            ],
        );
        raw.as_chunks::<4>()
            .0
            .iter()
            .map(|b| f32::from_le_bytes(*b))
            .collect()
    }
}

impl Drop for Tools {
    fn drop(&mut self) {
        if !std::thread::panicking() {
            let _ = std::fs::remove_dir_all(&self.work);
        }
    }
}

/// The picture showing `at` seconds in (the first, before them all).
fn showing(frames: &[(f64, Vec<u8>)], at: f64) -> &[u8] {
    &frames
        .iter()
        .rev()
        .find(|(time, _)| *time <= at + 1e-6)
        .unwrap_or(&frames[0])
        .1
}

/// The time a frame shows, from its row of blocks: the middle of each block, light or dark.
fn read_code(picture: &[u8], width: usize, height: usize) -> i64 {
    // The blocks fill the top third of the picture; this reads the middle half of them, away
    // from their edges.
    let (top, bottom) = (height / 12, height / 4);
    (0..16).fold(0, |code, bit| {
        let x = (2 * bit + 1) * width / 32;
        let (sum, n) = (top..bottom).fold((0u32, 0u32), |(sum, n), y| {
            (sum + u32::from(picture[y * width + x]), n + 1)
        });
        if sum / n > 128 {
            code | (1 << bit)
        } else {
            code
        }
    })
}

/// The bitrates clipper-service asks for a clip this long (`proxyRequest`).
fn spec_for(duration_sec: f64) -> ProxySpec {
    let budget_kbps = MAX_BYTES * 8.0 / 1000.0 / duration_sec;
    let video_kbps = 400.min((budget_kbps - 64.0).floor() as u32);
    ProxySpec {
        max_width: 854,
        max_height: 480,
        fps: 4,
        gop: 8,
        video_kbps,
        max_video_kbps: video_kbps * 3 / 2,
        audio_kbps: 64,
        max_bytes: MAX_BYTES as u64,
        version: 1,
    }
}

/// A tone switched on and off at uneven times.
const GATED_TONE: &str =
    "aevalsrc='0.5*sin(2*PI*1000*t)*gt(sin(13*t)+sin(7.3*t)+sin(3.1*t)\\,0.5)':s=48000:c=stereo";

/// The proxy's sound's loudness, 1 ms at a time.
fn envelope(samples: &[f32]) -> Vec<f32> {
    samples
        .chunks(RATE / 1000)
        .map(|c| c.iter().map(|s| s.abs()).sum::<f32>() / c.len() as f32)
        .collect()
}

/// How far behind `reference` `audio` is, in ms, by lining their loudness up (within ±300 ms).
fn audio_offset_ms(audio: &[f32], reference: &[f32]) -> i64 {
    let (a, r) = (envelope(audio), envelope(reference));
    let n = a.len().min(r.len());
    let score = |lag: i64| -> f64 {
        (0..n)
            .filter_map(|i| {
                let j = i as i64 - lag;
                (j >= 0 && (j as usize) < n).then(|| f64::from(a[i] * r[j as usize]))
            })
            .sum()
    };
    (-300..=300)
        .max_by(|&x, &y| score(x).total_cmp(&score(y)))
        .unwrap()
}

/// What a proxy's checked for.
struct Expect {
    audio: bool,
    /// Whether its pictures show their times (made here, not recorded).
    coded: bool,
    decode: Decode,
}

/// Makes a proxy of `original` both ways and checks they agree.
fn compare(tools: &Tools, original: &Path, expect: Expect) {
    let duration: f64 = tools.probe(original, "format=duration")[0].parse().unwrap();
    let spec = spec_for(duration);
    let output = original.with_extension("desktop-proxy.mp4");
    let thumbnail = ThumbnailSpec {
        at_sec: duration / 2.0,
        max_width: 1280,
    };
    let made = proxy::make_with(
        original,
        &output,
        &spec,
        thumbnail,
        expect.decode,
        &AtomicBool::new(false),
    )
    .expect("the proxy is made");
    let reference = tools.ffmpeg_proxy(original, &spec);
    let name = original.file_name().unwrap().to_string_lossy();

    // The format clipper-service checks.
    let streams = tools.probe(
        &output,
        "stream=codec_type,codec_name,profile,width,height,r_frame_rate,channels",
    );
    let video: Vec<&str> = streams[0].split(',').collect();
    assert_eq!(video[..2], ["h264", "Main"], "{name}: {streams:?}");
    let reference_streams = tools.probe(
        &reference,
        "stream=codec_type,codec_name,profile,width,height,r_frame_rate,channels",
    );
    let reference_video: Vec<&str> = reference_streams[0].split(',').collect();
    assert_eq!(
        video[2..],
        reference_video[2..],
        "{name}: the same size and frame rate"
    );
    assert_eq!(
        (made.size.0.to_string(), made.size.1.to_string()),
        (video[3].to_owned(), video[4].to_owned())
    );
    assert_eq!(
        streams.len(),
        reference_streams.len(),
        "{name}: {streams:?}"
    );
    assert_eq!(made.has_audio, expect.audio);
    if expect.audio {
        assert!(
            streams[1].starts_with("aac,LC,audio,1,"),
            "{name}: mono AAC: {streams:?}"
        );
    }
    assert_eq!(made.version, spec.version);

    let start: f64 = tools.probe(&output, "format=start_time")[0]
        .parse()
        .unwrap();
    assert!(start.abs() < 0.001, "{name} starts at {start}");
    let length: f64 = tools.probe(&output, "format=duration")[0].parse().unwrap();
    let reference_length: f64 = tools.probe(&reference, "format=duration")[0]
        .parse()
        .unwrap();
    assert!(
        (length - reference_length).abs() <= 0.5 && (length - duration).abs() <= 0.5,
        "{name}: {length}s long, FFmpeg's {reference_length}s, the original {duration}s"
    );
    assert!((made.duration_sec - length).abs() < 0.05);

    let bytes = std::fs::metadata(&output).unwrap().len();
    let budget = f64::from(spec.max_video_kbps + spec.audio_kbps) * 1000.0 / 8.0 * length;
    assert_eq!(made.bytes, bytes);
    assert!(
        (bytes as f64) <= budget.min(MAX_BYTES),
        "{name}: {bytes} bytes, over {budget}"
    );

    // The same picture at the same time, within one of the proxy's frames.
    let size = (made.size.0 as usize, made.size.1 as usize);
    let frames = tools.frames(&output, size);
    let reference_frames = tools.frames(&reference, size);
    assert!(
        frames.len().abs_diff(reference_frames.len()) <= 1,
        "{name}: {} frames, FFmpeg's {}",
        frames.len(),
        reference_frames.len()
    );
    let mut at = 0.0;
    let (mut worst, mut most_different) = (0, 0.0f64);
    while at < reference_length - 0.25 {
        let (ours, theirs) = (showing(&frames, at), showing(&reference_frames, at));
        // Two encodes of the same picture differ by a few levels on average; a different moment
        // in a game or the test pattern by far more.
        let difference = ours
            .iter()
            .zip(theirs)
            .map(|(a, b)| f64::from(a.abs_diff(*b)))
            .sum::<f64>()
            / ours.len() as f64;
        most_different = most_different.max(difference);
        if std::env::var_os("PROXY_TEST_VERBOSE").is_some() {
            let apart = |a: &[u8], b: &[u8]| {
                a.iter()
                    .zip(b)
                    .map(|(x, y)| f64::from(x.abs_diff(*y)))
                    .sum::<f64>()
                    / a.len() as f64
            };
            let before = apart(ours, showing(&reference_frames, at - 0.25));
            let after = apart(ours, showing(&reference_frames, at + 0.25));
            if before < difference || after < difference {
                eprintln!(
                    "{name} at {at:.2}s: {difference:.1} apart, {before:.1} from FFmpeg's frame before, {after:.1} after"
                );
            }
        }
        if expect.coded {
            let (ours, theirs) = (
                read_code(ours, size.0, size.1),
                read_code(theirs, size.0, size.1),
            );
            worst = worst.max((ours - theirs).abs());
            if std::env::var_os("PROXY_TEST_VERBOSE").is_some() {
                eprintln!("{name} at {at:.2}s: {ours}cs, FFmpeg's {theirs}cs");
            }
            assert!(
                (ours - theirs).abs() <= FRAME_TOLERANCE_CS,
                "{name} at {at}s: shows {ours}cs, FFmpeg's {theirs}cs"
            );
        }
        at += 0.37;
    }
    eprintln!(
        "{name}: frames at most {worst}cs off FFmpeg's, {most_different:.1} levels apart on average at most"
    );
    assert!(most_different < 12.0, "{name}: a picture isn't FFmpeg's");

    if expect.audio {
        let offset = audio_offset_ms(&tools.audio(&output), &tools.audio(&reference));
        assert!(
            offset.abs() <= 30,
            "{name}: the audio is {offset} ms off FFmpeg's"
        );
        eprintln!("{name}: the audio is {offset} ms off FFmpeg's");
    }

    // The thumbnail is the one the thumbnail module makes from the original.
    let expected = clipper_capture::video::thumbnail::jpeg(original, thumbnail.at_sec, 1280)
        .expect("a thumbnail from the original");
    let ours = image::load_from_memory(&made.thumbnail).unwrap().to_luma8();
    let theirs = image::load_from_memory(&expected).unwrap().to_luma8();
    assert_eq!(ours.dimensions(), theirs.dimensions(), "{name}'s thumbnail");
    let (w, h) = ours.dimensions();
    if expect.coded {
        assert_eq!(
            read_code(ours.as_raw(), w as usize, h as usize),
            read_code(theirs.as_raw(), w as usize, h as usize),
            "{name}'s thumbnail is the same frame"
        );
    }
}

#[test]
fn matches_ffmpeg_on_a_variable_frame_rate_recording() {
    let Some(tools) = Tools::new("vfr") else {
        return;
    };
    let original = tools.recording("vfr.mp4", 9.0, &[GATED_TONE], &["-bf", "0"]);
    compare(
        &tools,
        &original,
        Expect {
            audio: true,
            coded: true,
            decode: Decode::Auto,
        },
    );
}

#[test]
fn decodes_in_software_too() {
    let Some(tools) = Tools::new("software") else {
        return;
    };
    let original = tools.recording("software.mp4", 6.0, &[GATED_TONE], &["-bf", "0"]);
    compare(
        &tools,
        &original,
        Expect {
            audio: true,
            coded: true,
            decode: Decode::Software,
        },
    );
}

#[test]
fn keeps_late_audio_late() {
    // The audio starts 0.37 s after the video: an empty edit in the original, and in the proxy.
    let Some(tools) = Tools::new("late") else {
        return;
    };
    let original = tools.recording("base.mp4", 8.0, &[GATED_TONE], &["-bf", "0"]);
    let late = tools.path("late.mp4");
    tools.ffmpeg(&[
        "-i",
        original.to_str().unwrap(),
        "-itsoffset",
        "0.37",
        "-i",
        original.to_str().unwrap(),
        "-map",
        "0:v",
        "-map",
        "1:a",
        "-c",
        "copy",
        late.to_str().unwrap(),
    ]);
    compare(
        &tools,
        &late,
        Expect {
            audio: true,
            coded: true,
            decode: Decode::Auto,
        },
    );
}

#[test]
fn starts_a_cut_where_its_edit_list_does() {
    // Cut on this PC: its video starts on the keyframe before the cut, its edit list skipping
    // to the cut's first frame.
    let Some(tools) = Tools::new("cut") else {
        return;
    };
    let original = tools.recording("long.mp4", 9.0, &[GATED_TONE], &["-bf", "0", "-g", "60"]);
    let cut = tools.path("cut.mp4");
    clipper_capture::cut::cut(&original, &cut, 2.71, 8.0).unwrap();
    compare(
        &tools,
        &cut,
        Expect {
            audio: true,
            coded: true,
            decode: Decode::Auto,
        },
    );
}

#[test]
fn makes_a_proxy_without_audio() {
    let Some(tools) = Tools::new("silent") else {
        return;
    };
    let original = tools.recording("silent.mp4", 6.0, &[], &[]);
    compare(
        &tools,
        &original,
        Expect {
            audio: false,
            coded: true,
            decode: Decode::Auto,
        },
    );
}

#[test]
fn takes_only_the_first_of_several_audio_tracks() {
    // The mix first, as the recorder writes it, then a source's track that's a steady tone: if
    // that were taken, the sound wouldn't line up. And B-frames, whose reordering FFmpeg's
    // edit list makes up for.
    let Some(tools) = Tools::new("tracks") else {
        return;
    };
    let steady = "sine=frequency=300:sample_rate=48000";
    let original = tools.recording("tracks.mp4", 8.0, &[GATED_TONE, steady, steady], &[]);
    compare(
        &tools,
        &original,
        Expect {
            audio: true,
            coded: true,
            decode: Decode::Auto,
        },
    );
}

/// A recording of the user's, given by CLIPPER_PROXY_RECORDING:
/// `cargo test -p clipper-capture --test proxy -- --ignored --nocapture`
#[test]
#[ignore = "needs a recording: set CLIPPER_PROXY_RECORDING"]
fn matches_ffmpeg_on_a_recording() {
    let Some(recording) = std::env::var_os("CLIPPER_PROXY_RECORDING") else {
        eprintln!("CLIPPER_PROXY_RECORDING isn't set");
        return;
    };
    let Some(tools) = Tools::new("recording") else {
        return;
    };
    let original = tools.path("recording.mp4");
    std::fs::copy(recording, &original).unwrap();
    let audio = tools
        .probe(&original, "stream=codec_type")
        .iter()
        .any(|t| t == "audio");
    let started = std::time::Instant::now();
    compare(
        &tools,
        &original,
        Expect {
            audio,
            coded: false,
            decode: Decode::Auto,
        },
    );
    eprintln!("compared in {:?}", started.elapsed());
}

#[test]
fn stops_when_cancelled() {
    let Some(tools) = Tools::new("cancel") else {
        return;
    };
    let original = tools.recording("cancel.mp4", 3.0, &[GATED_TONE], &[]);
    let output = tools.path("cancel-proxy.mp4");
    let thumbnail = ThumbnailSpec {
        at_sec: 1.0,
        max_width: 1280,
    };
    let made = proxy::make(
        &original,
        &output,
        &spec_for(3.0),
        thumbnail,
        &AtomicBool::new(true),
    );
    assert_eq!(made, Err(ProxyError::Cancelled));
    assert!(!output.exists());
    assert!(!output.with_extension("partial").exists());
}
