# clipper-desktop

Clipper for Windows: keeps the last two minutes of gameplay and saves them as clips. Each audio
source goes on its own track, plus one mixed, loudness-normalized track. Signed in, it uploads
clips to [clipper-service](../service/README.md), which finds the moments worth posting, and
shows what it found as it happens.

Tauri 2: a Rust backend with a Vite + React UI in WebView2.

## Layout

```plaintext
desktop/
  src/                 the UI (Vite + React + Tailwind, @libs/web-ui)
    lib/commands.ts    typed wrappers for the Rust commands
    screens/           the home screen, and settings (a sidebar of pages)
    store/             Redux: the settings slice, persisted to a Tauri store file
  src-tauri/           the Tauri app crate: window, commands, the save hotkey, settings, account,
                       the clip queue, results
  crates/capture/      the capture engine, with no Tauri in it, so it can be tested on its own
  crates/contracts/    clipper-service's request and response types, generated from its contracts
  crates/uploader/     uploading a clip to clipper-service, with no Tauri in it
  Cargo.toml           the Cargo workspace
```

## Running it

Needs Rust (stable, `x86_64-pc-windows-msvc`) and WebView2, which Windows 11 includes. Signing
in needs `CLIPPER_CONVEX_URL` when it's built: `nx setup environment` writes the dev deployment's
into `.env.local`, which src-tauri/build.rs reads (or set it in the environment, e.g. for a release
build). Setting it when Clipper runs overrides it. Uploads go to `CLIPPER_SERVICE_URL`, read the
same way (from the environment when it's built or run), or in a debug build to clipper-service
running locally on :3008.

```bash
pnpm nx dev clipper-desktop       # tauri dev: Vite on :4212 plus the app, reloading on changes
pnpm nx build clipper-desktop     # tauri build: an NSIS installer in target/release/bundle
pnpm nx test clipper-desktop      # cargo test --workspace
pnpm nx check-rust clipper-desktop
pnpm nx tauri clipper-desktop -- <args>   # any other tauri CLI command
```

## How capture works now (MVP)

`Recorder` (crates/capture/src/recorder.rs) runs ffmpeg from PATH (or `CLIPPER_FFMPEG`):

- **Video:** the window picked in the app (`gfxcapture`, Windows.Graphics.Capture, by HWND).
  Nothing is recorded until one is. D3D11 frames go straight into `h264_mf`, the GPU's Media
  Foundation encoder, and never reach the CPU (about 7% of one core at 4K60). That's the NVIDIA MFT here; `h264_nvenc` needs driver 610+ with ffmpeg 9.
- **Windows only send frames when they change.** `fps` fills the gaps between frames, but
  segments are only cut on video keyframes, so a window that sends none (minimized, a static app,
  or after some display mode changes) would leave audio piling up in one segment. A run that
  finishes no segment for 10s starts over instead, and says why. Games redraw every frame, so
  they're fine. A closed window stops recording until another is picked. Switching windows starts
  the buffer over.
- **Audio tracks** (crates/capture/src/audio.rs), one WASAPI capture each, set in Settings →
  Audio. Any of them can be switched off; with none, there's no audio.
  - **Game**: the window's process, and its children.
  - **Discord**: whichever of `Discord.exe`, `DiscordPTB.exe` or `DiscordCanary.exe` is running,
    from the top of its process tree.
  - **Microphone**: the device chosen in settings, or Windows' default. A chosen device isn't
    swapped for another when it's missing.

  Every track switched on is in every recording, whether or not its source is there yet. A track
  whose program isn't running, or whose microphone isn't connected, is silence, and keeps
  checking every second; when Discord starts (or the microphone's plugged in) halfway through,
  its track starts carrying it, without recording starting over. The home screen shows each
  track's level, and why it's silent: muted for "Discord isn't running", a warning badge for a
  microphone that isn't connected.

  They're interleaved into one raw PCM stream on ffmpeg's stdin (2 channels per track), so they
  can't drift apart, and ffmpeg splits it back into a titled AAC track each. A source that's
  quiet, or fails to start, is silence. The audio clock starts when ffmpeg starts reading stdin,
  after it's opened the video source, so audio and video start together (measured within a frame).

- ffmpeg writes 2s MPEG-TS segments to `%LOCALAPPDATA%\com.wuguishifu.clipper\buffer`. Old ones are
  deleted. **Alt+F9** (or the button) joins the newest segments covering 2 minutes (or since
  recording started) into `Videos\Clipper\<window title or "Clipper"> <date> <time>.mp4` and
  beeps.
- **Saved clips** have the video and every track copied as they are, plus, when there's at least
  one audio track, a **Mix** first (the default track, as most players only play the first). A
  recording with no audio tracks saves video only. With a Desktop track, Mix is Desktop +
  Microphone (apps are already in Desktop); without one, it's every track. It's measured with
  EBU R128 and turned toward -16 LUFS, at most +12 dB, then limited to -1 dBFS peaks. Tracks are named in MP4 by both `name` and `handler_name`.
- **Settings** are a Redux slice (src/store/settings.ts), persisted by redux-persist into a Tauri
  store, `preferences.json` in `%APPDATA%\com.wuguishifu.clipper`, as plain JSON
  (`serialize: false`). Rust reads that file at launch (src-tauri/src/settings.rs), so recording
  starts with the right tracks before the UI has loaded, and the UI sends it every change after
  that (`apply_settings`), once the saved settings have loaded.
- ffmpeg is in a Windows job object that ends it when Clipper ends, even if Clipper crashes.
- If ffmpeg exits, or its video stops (above), it's started again after 2s. Clips only come from
  the current run. Changing the window or tracks starts the buffer over.

`crates/contracts` has clipper-service's request and response types, generated at compile time
(typify) from the JSON Schema the clipper contracts write (`nx generate-schemas clipper-contracts`),
so the zod schemas there are the only definition.

## Signing in

Settings → Account signs in with Convex Auth, on the same accounts as the web apps
(platform/convex/app/convex/auth.ts): invite-only, with an emailed code to verify an address and to
reset a password. Using Clipper's server needs a `clipper` grant (admin-web), which the page shows.

Rust makes every call (src-tauri/src/account), over Convex's HTTP API, so the UI never holds a
token. The JWT stays in memory and is refreshed a minute before it expires; the refresh token
(which Convex Auth replaces on every refresh) is kept in Windows Credential Manager, as
`com.wuguishifu.clipper/convex-refresh-token`, so a session outlives the app. Signing out ends the
session with Convex too. Errors are worded as @libs/web-auth's sign-in form words them.

## Uploading clips

Every saved clip goes into a queue, in SQLite (`clips.sqlite3` in
`%LOCALAPPDATA%\com.wuguishifu.clipper`), and the home screen lists the recent ones with how their
upload is going. With **Upload clips automatically** on (Settings → Account; on by default), each
is queued as it's saved; otherwise its **Upload** button queues it. A worker (src-tauri/src/clips)
uploads one at a time, oldest first, as the signed-in user:

1. The first time, it reads the file's CRC64-NVME (S3's `x-amz-checksum-crc64nvme`), size, and
   duration (from the MP4's `mvhd`, so no ffprobe), and keeps them in the queue.
2. `POST /api/clips` creates the clip, or finds it if the same file was sent before (by checksum
   and size), and starts or picks up its multipart upload.
3. `GET /api/clips/:clipId/parts` says which 16 MiB parts the service has. The rest are read three
   at a time, signed (`POST …/parts`, with each part's CRC64-NVME) and PUT straight to storage,
   each retried with backoff. `POST …/complete` checks them against the whole file's checksum.
4. `POST …/process` sends it to be analyzed and cut. The clip shows as Sent.

Stopping partway (closing the app, losing the network) loses at most the parts in flight: the next
try starts from what the service has. While signed out the queue waits for a sign-in; when the
service can't be reached, or doesn't take the session, it tries again after 30 s, then longer, up
to 15 minutes. A clip the service says no to (too long, say), or whose file is gone, shows as
Couldn't upload, with why, and **Try again**.

## Results

Once a clip's sent, its row follows it through the pipeline live: preparing, finding moments,
cutting, then ready (or nothing found, or failed, with the stage it failed at and why). A ready
clip lists its moments: when, the title, the category and how sure Gemini was, with each cut's S3
key (cuts can't be downloaded from the app yet). The badge's tooltip has the clip's ID and
CRC64-NVME.

src-tauri/src/results.rs subscribes to `clipper/mine:recent` with the Rust `convex` client, as the
signed-in user: the user's 50 latest clips, pushed whenever one changes, so nothing polls. The
client asks Account for the session's token when it connects (and reconnects), and gets the new one
when Account refreshes it, or on a sign-in or sign-out. The UI matches the clips to the local ones
by clip ID. Signed out, or without a `clipper` grant, the list says so.

To upload a file without the app or an account, with clipper-service's API token:

```bash
CLIPPER_API_TOKEN=... cargo run -p clipper-uploader --example upload -- clip.mp4 [--process]
```

`--process` also sends it to be analyzed, which spends Gemini credit.

To try the recorder without the app, from `projects/clipper/desktop` (the Cargo workspace):

```bash
cargo run -p clipper-capture --example record -- --list                       # windows, audio apps
cargo run -p clipper-capture --example record -- 15 clip.mp4 --window VALORANT              # + desktop audio
cargo run -p clipper-capture --example record -- 15 clip.mp4 --window VALORANT --no-desktop --discord --mic
cargo run -p clipper-capture --example record -- --meter-inputs                # which inputs are live
```

### In-process capture (not used by the recorder yet)

`crates/capture/src/video` captures and encodes a window inside Clipper instead of through ffmpeg,
and audio is encoded alongside it:

- **Device** (`d3d.rs`): a Direct3D 11 device on the GPU driving the window's monitor, so frames
  don't cross between a laptop's two GPUs (`CLIPPER_ADAPTER=<part of a GPU's name>` picks another,
  to compare).
- **Capture** (`video/capture.rs`): Windows.Graphics.Capture with a free-threaded frame pool that
  follows the window's size. The newest frame is kept and an event set, and the video thread waits
  on that or a high-resolution timer. `MinUpdateInterval` is half a frame: at a whole frame, a
  window drawing at exactly 60 fps loses every other frame to jitter.
- **Pacing** (`video/pacer.rs`): each frame keeps its capture time (variable frame rate), and frames
  under ¾ of an interval apart are dropped. With no frame for 1.5 intervals, the last one repeats
  every interval, or while the window is minimized, a card goes out instead, so the stream never
  stops. Not minimized but silent for 10s means capture broke (a display mode change), and it
  starts again. A window that just isn't changing looks the same, so each restart in a row waits
  twice as long (up to about 5 minutes) until the window draws again.
- **Conversion** (`video/convert.rs`): the GPU's video processor turns each frame into NV12 at the
  run's size (the window's client area when it started, rounded down to even), cropping off the
  title bar and borders, and letterboxing a window resized since. Colour is BT.709, studio range.
  The minimized card is a black frame for now.
- **Encoding** (`video/encode.rs`, `video/h264.rs`): the Media Foundation hardware H.264 encoder on
  the same GPU (NVIDIA's, AMD's or Intel's), fed textures without copying them off the GPU. High
  profile, constant bitrate, no B-frames (frames come out in order, so the MP4 needs no reordering)
  and a keyframe forced every second of capture time.
- **Audio** (`audio_encode.rs`): the same per-source capture as the recorder's (see `audio.rs`),
  handed to an `AudioSink` instead of ffmpeg's stdin. `AacSink` encodes each source with Windows'
  AAC encoder (AAC-LC, 48 kHz stereo, 192 kbps) into its own `ReplayBuffer`. Audio is stamped on
  the same clock as video, by sample count from when capture started; WASAPI's own timestamps
  agree with that to within about 5ms.
- **MP4** (`mux.rs`): written by Clipper, header first, the tracks interleaved a second at a time.
  Each frame keeps its own time on a 90 kHz clock; each audio track is titled with its source and
  has an edit list for where it starts relative to the video. The first audio track plays by
  default and the others are alternatives to it.

```bash
cargo run -p clipper-capture --example capture-frames -- 10 --window VALORANT   # frames in vs. sent
cargo run --release -p clipper-capture --example record-video -- 10 --window VALORANT out.mp4 --desktop --mic
```

## Not built yet

- Watching or downloading a cut (clipper-service would sign a download URL for it).
- The recorder using the in-process capture above (each stream kept in a `ReplayBuffer` of
  encoded packets on one clock) instead of ffmpeg.
- ffmpeg and ffprobe bundled with the app, instead of found on PATH.
- A tray icon, and game detection.
