# clipper-desktop

Clipper for Windows: keeps the last few minutes of gameplay (up to two, set in Settings → Video) and saves them as clips. Each audio
source goes on its own track, plus one mixed, loudness-normalized track. Signed in, it uploads
clips to [clipper-service](../service/README.md), which finds the moments worth posting, and
shows what it found as it happens. Its library of cuts, and the editor that cuts a recording by
hand (from **Edit** on a recent clip, or Originals), are the same as clipper-web's, from
[@projects/clipper-ui](../ui/README.md), with the recordings on this PC added (see
[Recordings on this PC](#recordings-on-this-pc)).

Tauri 2: a Rust backend with a Vite + React UI in WebView2.

## Layout

```plaintext
desktop/
  src/                 the UI (Vite + React + Tailwind, @libs/web-ui)
    router.tsx         the routes: home at /, the library at /library, originals and their editor at
                       /originals, settings pages under /settings
    modules/           one folder per area, each with its own components/, hooks/, lib/, store/
      store/           the Redux store: combines the slices, persists settings to a Tauri store file
      tauri/           typed wrappers for the Rust commands, and the window's visibility
      capture/         the home screen, its tracks and meters, and the polled capture status
      clips/           the recent clips list and their uploads
      library/         the shared library, cut, originals and editor pages, their providers, and
                       what refreshes them
      clipper-service/ a typed client for calling clipper-service as the signed-in user
      settings/        the settings pages (a sidebar of pages), and the settings slice
      updates/         the update status, kept current from Rust, for Settings → Update and its badges
  src-tauri/           the Tauri app crate: window, tray, commands, the save hotkey, settings,
                       account, the clip queue, results, the clipper-service proxy, updates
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
running locally on :3008. Share links and **Open in browser** point at `CLIPPER_WEB_URL`, read the
same way (clipper-web running locally on :4206 in a debug build); without one, they're hidden.

```bash
pnpm nx dev clipper-desktop       # tauri dev, as Clipper Dev: Vite on :4212 plus the app, reloading on changes
pnpm nx build clipper-desktop     # tauri build: an NSIS installer in target/release/bundle
pnpm nx test clipper-desktop      # cargo test --workspace
pnpm nx test-web clipper-desktop  # the UI's *.spec.ts, with Node's test runner
pnpm nx check-rust clipper-desktop
pnpm nx tauri clipper-desktop -- <args>   # any other tauri CLI command
```

### Clipper Dev

`nx dev` runs with src-tauri/tauri.dev.conf.json, which makes the app **Clipper Dev**
(`dev.wuguishifu.clipper.dev`), so it can run next to an installed Clipper without touching it
(src-tauri/src/variant.rs):

|                                                              | Clipper                                                                     | Clipper Dev                                       |
| ------------------------------------------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------- |
| App data (`clips.sqlite3`, `preferences.json`, window state) | `%LOCALAPPDATA%\dev.wuguishifu.clipper`, `%APPDATA%\dev.wuguishifu.clipper` | the same, under `dev.wuguishifu.clipper.dev`      |
| Session in Credential Manager                                | `dev.wuguishifu.clipper/convex-refresh-token`                               | `dev.wuguishifu.clipper.dev/convex-refresh-token` |
| Sign-in links                                                | `clipper://`                                                                | `clipper-dev://`                                  |
| Default library                                              | `Videos\Clipper`                                                            | `Videos\Clipper Dev`                              |
| Default save shortcut                                        | Alt+F9                                                                      | Alt+Shift+F9                                      |

The single-instance lock follows the identifier too, so launching one doesn't just bring the other
forward.

### Testing with Claude

Claude can try Clipper Dev end to end (with computer use) signed in as a dev user, without anyone
typing a password. The dev user is an account on the dev Convex deployment with only the `clipper`
grant. Its email and password are in Infisical's **dev** environment at `projects/clipper/desktop`
(`CLIPPER_DEV_EMAIL`, `CLIPPER_DEV_PASSWORD`), and `nx setup environment` writes them into
`.env.local` with `ENVIRONMENT=development` only.

1. Set `CLIPPER_DEV_AUTO_SIGN_IN=1` (in Infisical, or in the environment), and run
   `nx setup environment`.
2. Run `pnpm nx dev clipper-desktop`. At startup it signs in as the dev user, unless a session's
   already saved; the log says `dev auto sign-in: signed in as the dev user`.
3. Only **Clipper Dev** is touched: its own app data, library and Credential Manager entry (see
   above). An installed Clipper keeps its session.

The sidebar's **Dev** screen (`/dev`) shows the account's email, whether it has the `clipper`
grant, and the Convex URL, with **Sign in as dev user** and **Sign out**. Rust reads the account
when it's asked for (src-tauri/src/dev.rs, from the environment or `.env.local`), never when it's
built, and the module, its commands and the Dev screen are only in debug builds and development
bundles. Release builds have none of it, which the release workflow checks for.

## Releases

Merging a change that affects Clipper to main builds the NSIS installer on Windows and publishes it
as a GitHub prerelease tagged `clipper-desktop-vX.Y.Z`, one patch version up
(.github/workflows/build-tauri-apps.yml, configured by [tauri-app-config.json](tauri-app-config.json)).
A stable release is made by running that workflow by hand with `project: clipper-desktop` and a
bump type. Its notes list the PRs labeled `desktop:clipper-desktop` that were merged since the last
stable release. The workflow sets the Cargo
workspace's version, so the one in Cargo.toml stays at its placeholder. `CLIPPER_CONVEX_URL` and
`CLIPPER_SERVICE_URL` and `CLIPPER_WEB_URL` are baked in from the repository's Actions variables
of the same names. The
installer isn't code-signed, so SmartScreen warns about it.

The installer is signed for `tauri-plugin-updater` instead (`"updater": true` in
tauri-app-config.json). The build runs in the `clipper-desktop` GitHub environment, whose secrets
`TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` sign it. Its
`TAURI_SIGNING_PUBLIC_KEY` is added to the app's config as the updater's `pubkey`, so only release
builds carry the updater's config. Each release also gets `dev.wuguishifu.clipper.update.json`,
Tauri's update manifest, which apps-directory-web's `/api/tauri/dev.wuguishifu.clipper/update`
serves. After any app with the updater releases, the workflow tells that endpoint to refresh
(`POST $APPS_DIRECTORY_WEB_BASE_URL/api/tauri/revalidate`, with the repository's
`APPS_DIRECTORY_WEB_BASE_URL` variable and `APPS_DIRECTORY_WEB_API_TOKEN` secret,
apps-directory-web's `API_TOKEN`).

Once a release is published, the workflow runs `nx postrelease clipper-desktop`, which tells
clipper-web to refresh its downloads page (`POST $RELEASES_WEB_BASE_URL/api/releases/revalidate`).
Both values come from the `clipper-desktop` GitHub environment: the variable
`RELEASES_WEB_BASE_URL` (clipper-web's base URL) and the secret `RELEASES_REVALIDATE_TOKEN`, which
has to match clipper-web's own `RELEASES_REVALIDATE_TOKEN`.

## Updates

Clipper updates itself with `tauri-plugin-updater` (src-tauri/src/updater.rs), from
apps-directory-web's update endpoint for Tauri apps
(`$APPS_DIRECTORY_WEB_BASE_URL/api/tauri/dev.wuguishifu.clipper/update`). Only release builds do: the
release workflow adds the updater's config, with the public key updates are verified against, and
bakes in `APPS_DIRECTORY_WEB_BASE_URL` from the repository's Actions variable. Any other build says
it doesn't update itself.

- **Checking:** 10s after launch, then every 6 hours, when the update settings change, and from
  **Check now**. Stable releases only, unless **Get prerelease updates** is on.
- **Downloading:** straight away with **Automatically download new updates** on (the default),
  else from **Download**. It's verified, then kept in `updates` in
  `%LOCALAPPDATA%\dev.wuguishifu.clipper`, with a notification once it's ready.
- **Installing:** **Install** (greyed out until it's downloaded) waits for a clip that's being
  written, stops recording and runs the installer, which ends Clipper and starts the new version. An
  update that isn't installed then installs at the next launch, before recording starts, after
  being verified again (offline too).

Settings → Update shows all of this, and Settings in the sidebar and Update in the settings pages
are badged while there's a newer version.

## The window and the tray

Clipper runs in the tray (src-tauri/src/tray.rs), so recording, the save shortcut and uploads carry on with
no window open. Closing the window leaves it there, with a notification the first time; only the
tray menu's **Quit Clipper** ends it, after waiting (up to 5s) for a clip that's being written.
Starting Clipper again while it's running opens the running one's window
(`tauri-plugin-single-instance`).

- **The icon:** a left click opens the window. It's greyed out while nothing's recording, and its
  tooltip says what is.
- **The menu:** what's recording, **Save clip**, **Open originals folder**, **Show Clipper** and
  **Quit Clipper**.
- **Closing the window** frees its webview, and the UI loads again when it's opened. With Settings
  → General → **Keep Clipper's window loaded** on, it's only hidden, so it opens as it was, and
  the UI stops polling while hidden. Either way it opens at the size and place it was left
  (`tauri-plugin-window-state`), so tauri.conf.json doesn't make the window itself.
- **Launch at startup** (Settings → General): off, **Launch** or **Launch minimized**.
  src-tauri/src/startup.rs keeps a value in the user's `Run` registry key in step with it, at every
  launch and change, starting Clipper with `--autostart`; minimized, that launch stays in the tray
  until it's opened. A dev build never adds the value.
- **Appearance** (Settings → General): light, dark, or Windows' setting (the default). Rust sets it
  on the app, at launch and at every change, so the title bar and the webview's
  `prefers-color-scheme`, which the UI follows, both have it from when the window opens.
- **Save shortcut** (Settings → General): Alt+F9 unless another's picked. It works from anywhere
  (src-tauri/src/save_shortcut.rs), so it needs Ctrl or Alt, or a key that doesn't type
  anything, like F9 or End. Raw Input tells Clipper about it without taking it from the game or app
  in front. One that another app has registered with Windows never reaches Clipper, so it's turned
  down, keeping the one before. Nor does Windows send any while a window running as administrator is
  in front, unless Clipper is as well. While another's being picked, pressing the current one
  doesn't save a clip.
- **A failed save** shows a notification with why, unless the window's in front.
- **Sharing the window** (e.g. in Discord) shares its sound too. WebView2 normally plays audio from
  a process that per-app capture misses, so Clipper turns its `AudioServiceOutOfProcess` feature off
  (`BROWSER_ARGS` in tray.rs), and it plays from WebView2's main process instead. The cost is that
  audio output isn't sandboxed, and a crash in it takes the webview down. Every webview has to be
  opened with the same arguments, as they share a data folder.

## What's recorded

`src-tauri/src/games.rs` looks at the open windows every second and picks what's recorded:

- **A game**, once one of its windows has been up (shown, not minimized, at least 640×360) for 3
  seconds, so launchers and splash screens don't each start the buffer over. A game is:
  - one the user chose to record in Settings → Games, matched by its executable's file name (case
    aside), under the name they gave it; or
  - with **Detect games automatically** on (the default), one Clipper knows: its executable's path
    ends with one of the list's (src-tauri/src/game_list.rs, from
    [clipper-games](../games)), like `win64/cs2.exe`;
  - unless the user chose to **ignore** that executable, which is never recorded.

  Its session lasts until it exits, stops being a game (taken off the list, ignored, or detecting
  turned off), or has had no window for 3 seconds: minimizing it or switching away from it doesn't
  end it (clips show "Window not in focus" while it's minimized). With two games running, the one
  in front is recorded once it's been there 3 seconds.

- **Else the desktop**, with Settings → Games → **Record the desktop** on (the default), so a
  Discord call can be clipped with no game running. Off, Clipper waits for a game.
- **A pin** overrides both: the home screen's picker pins the desktop or a window until it's
  unpinned, its window closes, or Clipper restarts.

The list of games Clipper knows is built in (`tauri build` and `tauri dev` fetch it first with
[tools/build-assets](../../../tools/build-assets), and build without it if they can't), and a newer
one is fetched from clipper-service's `GET /api/games` at launch and daily, kept in
`games-list.json` in `%LOCALAPPDATA%\dev.wuguishifu.clipper`. Each detected game that's recorded
is noted in `games-seen.json` there, which Settings → Games lists under **Detected** to rename
(which adds it to the user's games) or ignore.

The home screen and the tray say which of these it is. A game that can't be captured (one running
as administrator, say) stays picked, with the error shown, rather than the desktop being recorded
instead.

### The recording notice

When a game starts recording (one the detector picked, listed or known: not the desktop or a pin), a notice with its
name, "Recording" and the save shortcut shows in a corner of its monitor (the top-right by default) for 4 seconds
(src-tauri/src/notice.rs, drawn by notice.html). It waits until the recorder has been capturing
the game's window, with frames coming in, for 2 seconds, and a session that ends or switches games
before then gets none. It's a window of its own: transparent, on top, out of the taskbar,
click-through and never activated, so it can't take focus from a fullscreen game. Window capture
records only the game's window, so it isn't in clips; an exclusive-fullscreen game is drawn over
it. Settings → General → App → **Show a notice when recording starts** turns it off, and **Notice
position** picks the corner.

## How capture works

`Recorder` (crates/capture/src/recorder.rs) captures and encodes inside Clipper, and keeps the last
clip length (Settings → Video, 0:10 to 2:00, default 2:00) of every stream in memory, encoded
(`ReplayBuffer`: about 225 MB a minute of 4K video at 30 Mbps, 1.4 MB per audio track). Nothing is
written to disk until a clip is saved. Changing the clip length resizes the buffers in place: a
shorter one drops older footage right away, a longer one fills as it records.

- **Video:** one window, or the desktop (the primary monitor, mouse cursor included), picked as in
  [What's recorded](#whats-recorded). Switching starts the buffer over. The desktop is recorded at
  the primary monitor's size; if its display mode changes (resolution or refresh rate) or another
  monitor is made primary, the buffer starts over on the primary monitor as it is now. A desktop
  that isn't changing sends no frames, so it shows as live once it's sent one.
  - **Device** (`d3d.rs`): a Direct3D 11 device on the GPU driving the recorded monitor, so frames
    don't cross between a laptop's two GPUs (`CLIPPER_ADAPTER=<part of a GPU's name>` picks
    another, to compare).
  - **Capture** (`video/capture.rs`): Windows.Graphics.Capture with a free-threaded frame pool
    that follows the window's size. The newest frame is kept and an event set, and the video
    thread waits on that or a high-resolution timer. `MinUpdateInterval` is half a frame: at a
    whole frame, a window drawing at exactly 60 fps loses every other frame to jitter.
  - **Pacing** (`video/pacer.rs`): each frame keeps its capture time (variable frame rate, up to
    60 fps), so motion keeps the game's own timing. Windows only send frames when they change:
    with no frame for 1.5 intervals the last one repeats every interval, or while the window is
    minimized a "Window not in focus" card goes out instead (`video/card.rs`: drawn once a run
    with Direct2D at the video's size), so the video never stops and the buffer keeps what came
    before. Not minimized but silent for 10s means capture broke (a display mode change), and it
    starts again without dropping the buffer. A window that just isn't changing looks the same,
    so each restart in a row waits twice as long (up to about 5 minutes) until the window draws
    again. The home screen shows which of these the video is: live, the card, or (after 3s
    without a new frame) the last frame repeated.
  - **Conversion** (`video/convert.rs`): the GPU's video processor turns each frame into NV12 at
    the run's size (the window's client area when it started, scaled down to the resolution set in
    Settings → Video if it's taller, rounded down to even), cropping off the title bar and borders,
    and letterboxing a window resized since. Changing the resolution starts the buffer over. Colour is BT.709, studio
    range.
  - **Encoding** (`video/encode.rs`, `video/h264.rs`): the Media Foundation hardware H.264
    encoder on the same GPU (NVIDIA's, AMD's or Intel's), fed textures without copying them off
    the GPU (about 0.4ms of the video thread's time a frame). High profile, constant bitrate (30
    Mbps at 1440p and up, less by pixel count below that, down to 8 Mbps), no B-frames (frames come out in order, so the MP4 needs no reordering) and a keyframe
    forced every second of capture time, so a clip starts at most a second early.
  - **GPU resets** (a driver update or crash): everything on the old device is gone, so the video
    starts again on a new one (device, capture, converter and encoder; tried for 10s), keeping the
    buffer. A new encoder can write different parameter sets (SPS/PPS), and an MP4 track has only
    one, so a clip saved across the change starts where it happened.
- **Audio tracks** (crates/capture/src/audio.rs), one WASAPI capture each, set in Settings →
  Audio. Any of them can be switched off; with none, there's no audio.
  - **Game**: the window's process, and its children. On the desktop there's no one process, so
    it's everything the speakers play instead (`Desktop`); Discord is in that too, so the Mix
    leaves Discord's own track out rather than have it twice.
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

  The tracks are interleaved into one stream on the wall clock, so they can't drift apart, and
  handed to an `AudioSink`: `AacSink` (`audio_encode.rs`) encodes each with Windows' AAC encoder
  (AAC-LC, 48 kHz stereo, 192 kbps) into its own buffer, and keeps the tracks the Mix has
  (`mix.rs`) raw, side by side, in one more (about 23 MB a minute per mixed track), because the
  Mix's gains depend on the whole clip. Audio is stamped on the same clock as
  video, by sample count from when capture started; WASAPI's own timestamps agree with that to
  within about 5ms, and a flash-and-beep test measures audio and video within a frame.

- **The save shortcut** (Alt+F9 by default, or the button) saves the last 2 minutes (or since recording started) into
  `<library>\originals\<window title or "Clipper"> <date> <time>.mp4` and beeps (see
  [Where clips go](#where-clips-go)). Clipper writes the
  buffers out as an MP4 (`mux.rs`: header first, the tracks interleaved a second at a time, each
  frame at its own time on a 90 kHz clock, each audio track titled and lined up with the video by
  an edit list), the Mix first. Two minutes with a Mix takes under a second.
- **Saved clips** have the video and every track copied as they are, plus, when there's at least
  one audio track, a **Mix** first (the default track, as most players only play the first). A
  recording with no audio tracks saves video only. With a Desktop track, Mix is Desktop +
  Microphone (apps are already in Desktop); without one, it's every track. It's measured from
  the clip's first frame (EBU R128 integrated loudness, with the `ebur128` crate) and turned
  toward -16 LUFS, at most +12 dB, then limited to -1 dBFS peaks: the gain comes down over 5ms
  before a peak and recovers over 50ms. With **Normalize volume** on (Settings → Audio), each
  source is measured the same way first and balanced before they're added: each is turned
  toward the average loudness of the sources (at most 20 dB up or down), and the microphone is put
  4 LU over that, so commentary sits just on top of the game. A microphone that's turned up is
  gated first (a downward expander a little over its noise floor), so the hiss between words isn't
  turned up with it. A source under -65 LUFS is left as it is, and the Mix may come back up past
  +12 dB by however far a source was turned down. With **Voice isolation** on (Settings → Audio,
  Automatic by default), the microphone's background noise is taken out before any of that, with
  DeepFilterNet3 (the `deep_filter` crate, its model built in, run on tract): brought to an
  ordinary level for the model and turned back after, cleaned in mono, lined up with the rest by
  removing the model's delay, and turned down by at most the strength picked (30, 18, 12 or 6 dB:
  the model's output with that much of the original mixed back in). Automatic measures how far the
  voice is over its noise floor and cleans a noisier one harder: 30 dB at 30 dB SNR and under, 6
  dB at 42 dB and over. Settings → Audio can record 15 seconds from the microphone and play it back at
  each strength, turned up alike, to pick one by ear (`src-tauri/src/voice_test.rs`; the takes go
  in `voice-test` in the app's local data folder and are replaced by the next test). Two minutes takes about 5 seconds
  on one core. Only the Mix changes: the separate tracks are what was recorded. Tracks are named in MP4 by both `name` and
  `handler_name`. Nothing outside Clipper is needed to record or save.
- **Settings** are a Redux slice (src/modules/settings/store/settings-slice.ts), persisted by redux-persist into a Tauri
  store, `preferences.json` in `%APPDATA%\dev.wuguishifu.clipper`, as plain JSON
  (`serialize: false`). Rust reads that file at launch (src-tauri/src/settings.rs), so recording
  starts with the right tracks before the UI has loaded, and the UI sends it every change after
  that (`apply_settings`), once the saved settings have loaded.
- If anything else fails (the encoder, audio, or a GPU that doesn't come back), recording starts
  over after 2s with empty buffers, and the home screen says why. Changing the window or tracks starts the buffers over.

## Recordings on this PC

Originals lists the clips that haven't been uploaded and are still on this PC (from the `clips`
table, below), newest first, before the uploaded ones, each marked by where it is. They're listed
signed out and offline too. Each has **Upload** (signed in with access) and **Delete**, and opens
in the editor, which plays it straight from its file through Tauri's asset protocol: Rust lets each
file through as it lists it (`list_local_clips`), so the UI can't read anything else. A frame from
its middle (crates/capture/src/video/thumbnail.rs) is made in the background the first time it's
listed and kept in `thumbnails` next to the database. The UI's side is
src/modules/library/lib/local-source.ts.

The editor's **Make cut** on one of these cuts it on this PC, keeping the recording
(crates/capture/src/cut.rs, about a tenth of a second for a cut of a minute, nothing installed):

- **Video** is copied as it is from the keyframe at or before the start (there's one every second),
  and an MP4 edit list skips to the start, so players decode the frames before it without showing
  them. The cut starts at the start of the frame showing at the start the editor picked, because a
  player drops a frame that starts even a millisecond before the edit.
- **Every audio track** is copied from the packet before the one the start falls in (AAC needs it
  to decode the first one cleanly), trimmed the same way, and titled as it was.
- It's written by `mux.rs`'s writer (header first), next to the cut and then moved into place, into
  `<library>\cuts\<title> <date> <time>.mp4`, with a thumbnail, and recorded in the `local_cuts`
  table (its title, category, game, the clip and range it's from, and how long it is).

The library lists these cuts first on its first page (not in a search), with the uploaded ones, by
the same game and category pickers. A cut on this PC has no share link, so its **Share** is greyed
out, saying why; it has **Show in folder** and **Delete** instead.

## Where clips go

The library folder (Settings → General; `Videos\Clipper` unless another's picked) holds
`originals`, the recordings the save shortcut saves, and `cuts`, the cuts made from them
(src-tauri/src/library.rs). Changing it only changes where new files go: the ones saved until then
stay where they are, and the settings page says so, with buttons to open the old and new folders.
The home screen's **Open originals folder** and the tray's open the current `originals`.

`crates/contracts` has clipper-service's request and response types, generated at compile time
(typify) from the JSON Schema the clipper contracts write (`nx generate-schemas clipper-contracts`),
so the zod schemas there are the only definition.

## Signing in

Settings → Account signs in with Convex Auth, on the same accounts as the web apps
(platform/convex/app/convex/auth.ts): invite-only, with an emailed code to verify an address and to
reset a password. Using Clipper's server needs a `clipper` grant (admin-web), which the page shows.

**Sign in with web** signs in on clipper-web instead (`CLIPPER_WEB_URL`, so it's hidden without
one), where someone may already be signed in (src-tauri/src/web_sign_in.rs):

1. Rust makes a random verifier, keeps it in memory, and opens `/desktop-sign-in` with its SHA-256.
2. The page's **Open in Clipper** makes a one-time code tied to that hash
   (platform/convex/app/convex/access/desktopSignIn.ts) and opens `clipper://sign-in?code=…`
   (`clipper-dev://` when the dev build sent `scheme=clipper-dev`; the page takes only those two).
3. Windows starts Clipper with the link, which hands it to the running one, and it signs in with
   the code and the verifier (Convex Auth's `desktop` provider). This PC gets a session of its own,
   not the browser's.

The installer registers `clipper://`; `nx dev` registers `clipper-dev://` for Clipper Dev, so each
build gets its own links. A link only works in the Clipper that started the sign-in, once, within
five minutes of the page making it.

Rust makes every call (src-tauri/src/account), over Convex's HTTP API, so the UI never holds a
token. The JWT stays in memory and is refreshed a minute before it expires; the refresh token
(which Convex Auth replaces on every refresh) is kept in Windows Credential Manager, as
`<identifier>/convex-refresh-token`, so a session outlives the app. Signing out ends the
session with Convex too. Errors are worded as @libs/web-auth's sign-in form words them.

Settings → Cloud holds the account's settings on clipper-service (finding clips with AI,
what new cuts start as): clipper-ui's `ClipperSettingsView`, the same as
clipper-web's settings page. They're saved on the service, not in `preferences.json`.

## Calling clipper-service from the UI

The UI can call clipper-service as the signed-in user without holding their token.
`clipperService` (src/modules/clipper-service/lib/client.ts) is an oRPC client for
clipper-contracts' `clipperRootRouter`, like clipper-web's, and `serviceFetch` is the `fetch` under
it. Each request goes to the `send_service_request` command (src-tauri/src/service_proxy.rs), which
adds the session's JWT (none when signed out, for the routes anyone can call) and sends it on.

- Only paths under clipper-service's `/api` are sent, checked after `..` is resolved, and redirects
  come back to the UI rather than being followed, so the token can't reach another host.
- The UI can't set `Authorization`, `Cookie` or `Host`.
- A call answers with the route's output. An answer that isn't a success is thrown as an ORPCError
  with its `status`: 401 signed out, 403 without a `clipper` grant. Any other error means the
  service couldn't be reached. Aborting a call drops its answer.
- Bodies are text both ways, so it's for the JSON routes. Uploads stay in Rust.

## Uploading clips

Every saved clip goes into a queue, in SQLite (`clips.sqlite3` in
`%LOCALAPPDATA%\dev.wuguishifu.clipper`), and the home screen lists the recent ones with how their
upload is going. With **Upload clips** on (Settings → Cloud; off by default, and saved on the signed-in account,
which this PC's copy follows; AI clips are greyed out while it's off), each is queued as
it's saved; otherwise it stays on this PC until its **Upload** button queues it. A worker (src-tauri/src/clips)
uploads one at a time, oldest first, as the signed-in user. Nothing uploads while a game (see What's recorded) is recorded (picked, or pinned), so uploads don't take its bandwidth: they start
once it's no longer recorded, and an upload under way when one starts stops and carries on from
there afterwards. Recording the desktop or any other window doesn't hold them up.

1. The first time, it reads the file's CRC64-NVME (S3's `x-amz-checksum-crc64nvme`), size, and
   duration (from the MP4's `mvhd`, so no ffprobe), and keeps them in the queue.
2. `POST /api/clips` creates the clip, or finds it if the same file was sent before (by checksum
   and size), and starts or picks up its multipart upload. If it isn't uploaded yet, its Gemini
   proxy goes up first: `GET …/proxy` gives the spec (422 for a clip too long for one), Media
   Foundation makes the proxy to it (crates/capture/src/proxy) in a few seconds a minute of
   recording, `POST …/proxy` signs a PUT straight to storage, and `POST …/proxy/complete` has the
   service check it and, with AI clips on, start analyzing it while the original uploads. The
   proxy is made whatever the AI setting, since the editor's auto detect uses it too. It's kept
   in `proxies` next to the database, by clip and spec, so an upload that stops and starts again
   doesn't make it again, and removed once the clip's sent or deleted. Any step that fails is
   logged, and the service makes its own proxy from the original instead.
   The same decode gives a frame from the middle of the clip, which goes up next (`POST
…/thumbnail`, then a PUT straight to storage): a JPEG at most 1280 wide, which the service
   lists the original by. Without a proxy it's decoded on its own
   (crates/capture/src/video/thumbnail.rs). One that can't be made or uploaded is logged, and the
   clip uploads without it.
3. `GET /api/clips/:clipId/parts` says which 16 MiB parts the service has. The rest are read three
   at a time, signed (`POST …/parts`, with each part's CRC64-NVME) and PUT straight to storage,
   each retried with backoff. `POST …/complete` checks them against the whole file's checksum.
4. `POST …/process` sends it to be analyzed and cut. The clip shows as Sent. With AI clips off
   (Settings → Cloud), the service keeps the original without analyzing it (`ai_disabled`), to
   cut by hand in Originals; that's Sent too. Either way its file is deleted, since the service
   keeps the original (which can be edited and downloaded there). A file that won't delete (open
   in a player, say) is left, and logged.

Stopping partway (closing the app, losing the network) loses at most the parts in flight: the next
try starts from what the service has. While signed out the queue waits for a sign-in; when the
service can't be reached, or doesn't take the session, it tries again after 30 s, then longer, up
to 15 minutes. A clip the service says no to (too long, say), or whose file is gone, shows as
Couldn't upload, with why, and **Try again**.

## Results

Once a clip's sent, its row follows it through the pipeline: preparing, finding moments,
cutting, then ready (or nothing found, or failed, with the stage it failed at and why). A ready
clip lists its moments: when, the title, the category and how sure Gemini was, with each cut's S3
key (cuts can't be downloaded from the app yet). The badge's tooltip has the clip's ID and
CRC64-NVME.

src-tauri/src/results.rs polls clipper-service's `GET /api/clips/recent` as the signed-in user:
the user's 50 latest clips. It asks every 3 s while any of them is still going through the
pipeline, every minute once they're all done, and straight away when a clip's sent, on a sign-in or
sign-out, and when the window comes to the front. The UI matches the clips to the local ones by
clip ID. Signed out, or without a `clipper` grant, the list says so.

To upload a file without the app, as a signed-in user (a web app's session has a Convex Auth
token; clipper-service's API token can't make clips, since every clip has an owner):

```bash
CLIPPER_USER_TOKEN=... cargo run -p clipper-uploader --example upload -- clip.mp4 \
  [--thumbnail frame.jpg] [--process]
```

`--thumbnail` uploads a JPEG as the original's thumbnail. `--process` also sends it to be
analyzed, which spends Gemini credit.

To try the recorder without the app, from `projects/clipper/desktop` (the Cargo workspace):

```bash
cargo run -p clipper-capture --example record -- --list                       # windows, audio apps
cargo run -p clipper-capture --example record -- 15 clip.mp4 --window VALORANT              # + desktop audio
cargo run -p clipper-capture --example record -- 15 clip.mp4 --window VALORANT --no-desktop --discord --mic
cargo run -p clipper-capture --example record -- --meter-inputs                # which inputs are live
cargo run -p clipper-capture --example capture-frames -- 10 --window VALORANT   # frames in vs. sent
cargo run --release -p clipper-capture --example record-video -- 10 --window VALORANT out.mp4 --desktop --mic
```

`cargo run -p clipper-capture --example cut -- <in.mp4> <out.mp4> <start> <end>` cuts a clip as
the editor does.

`cargo run -p clipper-capture --example voice -- <out dir> <track.f32>... --voice <mic.f32>`
remakes a Mix from raw tracks (48 kHz stereo `f32`, e.g. pulled out of a saved clip with ffmpeg)
without and with voice isolation, to compare them.

`capture-frames` reports what Windows.Graphics.Capture delivers and what the pacer would send,
without encoding; `record-video` runs the video and audio pipeline without the recorder around it
and prints how long conversion and encoding take.

## Not built yet

- Watching or downloading a cut (clipper-service would sign a download URL for it).
- Uploading a cut made on this PC.
