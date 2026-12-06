# clipper-desktop

Clipper for Windows: keeps the last two minutes of gameplay and saves them as clips. Each audio
source goes on its own track, plus one mixed, loudness-normalized track. You can sign in, for
sending clips to [clipper-service](../service/README.md) to find the moment worth posting; the
sending isn't built yet.

Tauri 2: a Rust backend with a Vite + React UI in WebView2.

## Layout

```plaintext
desktop/
  src/                 the UI (Vite + React + Tailwind, @libs/web-ui)
    lib/commands.ts    typed wrappers for the Rust commands
    screens/           the home screen, and settings (a sidebar of pages)
    store/             Redux: the settings slice, persisted to a Tauri store file
  src-tauri/           the Tauri app crate: window, commands, the save hotkey, settings, account
  crates/capture/      the capture engine, with no Tauri in it, so it can be tested on its own
  crates/contracts/    clipper-service's request and response types, generated from its contracts
  Cargo.toml           the Cargo workspace
```

## Running it

Needs Rust (stable, `x86_64-pc-windows-msvc`) and WebView2, which Windows 11 includes. Signing
in needs `CLIPPER_CONVEX_URL` when it's built: `nx setup environment` writes the dev deployment's
into `.env.local`, which src-tauri/build.rs reads (or set it in the environment, e.g. for a release
build). Setting it when Clipper runs overrides it.

```bash
pnpm nx dev clipper-desktop       # tauri dev: Vite on :4212 plus the app, reloading on changes
pnpm nx build clipper-desktop     # tauri build: an NSIS installer in target/release/bundle
pnpm nx test clipper-desktop      # cargo test --workspace
pnpm nx check-rust clipper-desktop
pnpm nx tauri clipper-desktop -- <args>   # any other tauri CLI command
```

## How capture works now (MVP)

`Recorder` (crates/capture/src/recorder.rs) runs ffmpeg from PATH (or `CLIPPER_FFMPEG`):

- **Video:** the source is picked in the app: the main display (`ddagrab`, Desktop Duplication)
  or one window (`gfxcapture`, Windows.Graphics.Capture, by HWND). Either way D3D11 frames go
  straight into `h264_mf`, the GPU's Media Foundation encoder, and never reach the CPU (about 7%
  of one core at 4K60). That's the NVIDIA MFT here; `h264_nvenc` needs driver 610+ with ffmpeg 9.
- **Windows only send frames when they change.** `fps` fills the gaps between frames, but
  nothing is recorded while a window sends none (minimized, or a static app), and no new
  segments are written. Games redraw every frame, so they're fine. A closed window falls back to
  the display. Switching sources starts the buffer over.
- **Audio tracks** (crates/capture/src/audio.rs), one WASAPI capture each, set in Settings →
  Audio:
  - **The whole display**: **Desktop** (everything the default output device plays, by loopback,
    so the game and Discord too) and the **Microphone**, if it's switched on.
  - **A window**: the tracks switched on, of **Game** (the window's process, and its children),
    **Discord** (whichever of `Discord.exe`, `DiscordPTB.exe` or `DiscordCanary.exe` is running,
    from the top of its process tree) and **Microphone**. None is fine: then there's no audio.
  - **Microphone** is the device chosen in settings, or Windows' default. A chosen device isn't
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
- If ffmpeg exits, it's started again after 2s. Clips only come from the current run. Changing
  the source or tracks starts the buffer over.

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

To try the recorder without the app, from `projects/clipper/desktop` (the Cargo workspace):

```bash
cargo run -p clipper-capture --example record -- --list                       # windows, audio apps
cargo run -p clipper-capture --example record -- 15 clip.mp4                  # the display
cargo run -p clipper-capture --example record -- 15 clip.mp4 --window VALORANT --no-desktop --discord --mic
cargo run -p clipper-capture --example record -- --meter-inputs                # which inputs are live
```

## Not built yet

- Sending clips to clipper-service: a resumable upload of each clip, and following its results
  live (clipper-service and Convex have what it needs).
- In-process capture (each stream kept in a `ReplayBuffer` of encoded packets on one clock),
  which would also record windows that stop drawing.
- ffmpeg and ffprobe bundled with the app, instead of found on PATH.
- A tray icon, and game detection.
