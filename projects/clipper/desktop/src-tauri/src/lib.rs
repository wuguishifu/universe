mod account;
mod clips;
// Signing in as the dev user, which release builds leave out entirely.
#[cfg(debug_assertions)]
mod dev;
mod game_list;
mod games;
mod library;
mod notice;
mod results;
mod save_shortcut;
mod seen_games;
mod service_proxy;
mod settings;
mod startup;
mod tray;
mod updater;
mod variant;
mod voice_test;
mod web_sign_in;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::mpsc::{self, Receiver, Sender};
use std::time::{Duration, Instant};

use account::{Account, AccountStatus, StepResult};
use clipper_capture::{
    AudioSource, CaptureSource, InputDevice, Recorder, RecorderConfig, TrackState, VideoState,
    WindowInfo, list_input_devices, list_windows, process_alive, window_exists,
};
use clips::{ClipList, Clips, LocalClip, LocalCut, LocalEdit};
use game_list::{GameListInfo, KnownGames};
use games::{Detector, Games, Mode};
use library::LibraryFolders;
use results::{Results, ResultsState};
use save_shortcut::SaveShortcut;
use seen_games::{SeenGame, SeenGames};
use serde::Serialize;
use service_proxy::{ServiceProxy, ServiceRequest, ServiceResponse};
use settings::{Settings, tracks_for};
use tauri::menu::MenuEvent;
use tauri::{AppHandle, Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_global_shortcut::ShortcutState;
use tauri_plugin_store::StoreExt;
use tauri_plugin_window_state::StateFlags;
use tray::{Tray, TrayStatus};
use updater::{UpdateStatus, Updates};
use variant::Variant;
use voice_test::VoiceTest;
use web_sign_in::WebSignIn;

/// How long Quit waits for a clip that's being written, so it isn't left half-written.
const QUIT_WAIT: Duration = Duration::from_secs(5);
/// How often the open windows are looked at for games.
const GAMES_TICK: Duration = Duration::from_secs(1);

/// What's wanted recorded, and why.
#[derive(Default)]
struct Targets {
    /// Picked by hand: recorded whatever else is running, until it's unpinned, its window
    /// closes, or Clipper restarts.
    pin: Option<CaptureSource>,
    /// What the games detector picked, and why: recorded when nothing's pinned.
    auto: Option<CaptureSource>,
    auto_mode: Option<Mode>,
    /// What the recorder was last told to record.
    applied: Option<CaptureSource>,
}

impl Targets {
    fn wanted(&self) -> Option<CaptureSource> {
        self.pin.clone().or_else(|| self.auto.clone())
    }

    /// Why what's recorded is recorded; `None` before the detector's first look.
    fn mode(&self) -> Option<Mode> {
        if self.pin.is_some() {
            Some(Mode::Pinned)
        } else {
            self.auto_mode.clone()
        }
    }
}

impl AppState {
    fn library(&self) -> LibraryFolders {
        library::folders(&self.default_library, &self.settings.lock().unwrap())
    }

    /// Where clips are saved now.
    fn originals_dir(&self) -> PathBuf {
        library::originals(&library::root(
            &self.default_library,
            &self.settings.lock().unwrap(),
        ))
    }
}

struct AppState {
    recorder: Recorder,
    /// The library folder when none's picked in settings: `Videos\Clipper` (`Clipper Dev` for a
    /// dev build).
    default_library: PathBuf,
    settings: Mutex<Settings>,
    targets: Mutex<Targets>,
    /// Wakes the games detector, so a change to the pin or the games list applies now.
    wake_games: Mutex<Sender<()>>,
    /// Set while a clip is being written, so a second press doesn't start another.
    saving: Mutex<bool>,
}

/// What the UI shows about the capture engine. Mirrored by `CaptureStatus` in
/// src/modules/tauri/lib/commands.ts.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    version: &'static str,
    buffer_seconds: u64,
    recording: bool,
    source: Option<CaptureSource>,
    /// Why `source` is recorded; `None` before the games detector's first look.
    mode: Option<Mode>,
    tracks: Vec<AudioSource>,
    /// Each track's state, in the order of `tracks`.
    track_states: Vec<TrackState>,
    buffered_seconds: f64,
    /// What the video shows; `None` when not recording.
    video_state: Option<VideoState>,
    last_error: Option<String>,
    library: LibraryFolders,
    /// The shortcut that saves a clip, as it's written for people.
    shortcut: String,
    /// False when Windows wouldn't give Clipper the shortcut, so pressing it does nothing.
    shortcut_available: bool,
}

/// Sent to the UI as `clip-saved` or `clip-failed`. Mirrored by `ClipEvent` in commands.ts.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ClipEvent {
    path: Option<String>,
    error: Option<String>,
}

#[tauri::command]
fn get_status(state: tauri::State<AppState>, save_shortcut: tauri::State<SaveShortcut>) -> Status {
    let recorder = state.recorder.status();
    // Taken (and its lock let go) before `library()` takes the settings: the games thread takes
    // the settings, then the targets, so holding the targets while taking the settings deadlocks.
    let mode = state.targets.lock().unwrap().mode();
    Status {
        version: env!("CARGO_PKG_VERSION"),
        buffer_seconds: state.recorder.window().as_secs(),
        recording: recorder.recording,
        source: recorder.source,
        mode,
        tracks: recorder.tracks,
        track_states: recorder.track_states,
        buffered_seconds: recorder.buffered_seconds,
        video_state: recorder.video_state,
        last_error: recorder.last_error,
        library: state.library(),
        shortcut: save_shortcut.label(),
        shortcut_available: save_shortcut.available(),
    }
}

#[tauri::command]
fn list_capture_windows() -> Vec<WindowInfo> {
    list_windows()
}

/// Tells the recorder what's wanted now (the pin, or else what the games detector picked), if
/// that's changed since it was last told, or always if `settings_changed` (the tracks or the
/// resolution may have). The caller holds the settings, so a settings change and a source change
/// can't interleave and leave the recorder with a stale source or stale tracks.
fn apply_capture(state: &AppState, settings: &Settings, settings_changed: bool) {
    let mut targets = state.targets.lock().unwrap();
    let wanted = targets.wanted();
    if !settings_changed && wanted == targets.applied {
        return;
    }
    targets.applied = wanted.clone();
    let tracks = tracks_for(wanted.as_ref(), settings);
    state
        .recorder
        .set_capture(wanted, tracks, settings.video.max_height);
    // Neither starts the buffer over, so it's no matter that they're sent with every change.
    state.recorder.set_window(settings.video.clip_duration());
    state
        .recorder
        .set_normalize_sources(settings.audio.normalize_volume);
    state
        .recorder
        .set_voice_isolation(settings.audio.voice_isolation());
}

/// Pins what's recorded, whatever games are running, or with `None` unpins it so games and the
/// desktop are picked again. Switching starts the buffer over.
#[tauri::command]
fn set_pin(state: tauri::State<AppState>, source: Option<CaptureSource>) {
    let settings = state.settings.lock().unwrap();
    state.targets.lock().unwrap().pin = source;
    apply_capture(&state, &settings, false);
    let _ = state.wake_games.lock().unwrap().send(());
}

/// The UI's settings, sent whenever they change (and once they're loaded). If that changes the
/// tracks or the resolution, the buffer starts over; a change to the clip duration, "Normalize
/// volume", "Voice isolation" or the games list applies now.
#[tauri::command]
fn apply_settings(
    app: AppHandle,
    state: tauri::State<AppState>,
    updates: tauri::State<Updates>,
    settings: Settings,
) {
    updates.settings_changed(&settings.updates);
    sync_startup(&app, settings.general.startup);
    app.set_theme(settings.general.theme.for_app());
    let mut current = state.settings.lock().unwrap();
    *current = settings;
    apply_capture(&state, &current, true);
    let _ = state.wake_games.lock().unwrap().send(());
}

/// Has Windows start Clipper at sign-in, or not, as `startup` says. A dev build never does: its
/// exe needs the dev server, so it's only logged.
fn sync_startup(app: &AppHandle, startup: settings::Startup) {
    if Variant::of(app.config()) == Variant::Dev {
        tracing::debug!(?startup, "a dev build doesn't start with Windows");
        return;
    }
    let result = std::env::current_exe()
        .map_err(|e| e.to_string())
        .and_then(|exe| {
            let name = app.package_info().name.as_str();
            startup::sync(startup::RUN_KEY, name, startup, &exe)
        });
    if let Err(error) = result {
        tracing::error!(error, ?startup, "couldn't update the startup entry");
    }
}

/// Looks for games every [`GAMES_TICK`] (or when woken), and records what's wanted: see
/// [`games`]. Also unpins a pinned window once it's closed.
fn follow_games(app: AppHandle, wake: Receiver<()>) {
    std::thread::spawn(move || {
        let mut detector = Detector::default();
        // The detected game last noted as seen, so each session is noted once.
        let mut noted: Option<String> = None;
        loop {
            let snapshot = games::look();
            let state = app.state::<AppState>();
            let known = app.state::<KnownGames>().current();
            let settings = state.settings.lock().unwrap();
            {
                let mut targets = state.targets.lock().unwrap();
                if let Some(CaptureSource::Window(window)) = &targets.pin
                    && !window_exists(window)
                {
                    tracing::info!(
                        title = window.title,
                        "the pinned window closed; unpinning it"
                    );
                    targets.pin = None;
                }
                let games = Games {
                    settings: &settings.games,
                    known: &known,
                };
                let (auto, mode) = detector.tick(Instant::now(), &snapshot, games, process_alive);
                if targets.auto_mode.as_ref() != Some(&mode) {
                    tracing::info!(?mode, "recording picked");
                }
                targets.auto = auto;
                targets.auto_mode = Some(mode);
            }
            apply_capture(&state, &settings, false);
            drop(settings);
            let detected = detector.detected();
            if detected.map(|(exe, _)| exe) != noted.as_deref() {
                if let Some((exe, name)) = detected {
                    app.state::<SeenGames>().record(
                        exe,
                        name,
                        chrono::Utc::now().timestamp_millis(),
                    );
                    let _ = app.emit(seen_games::CHANGED_EVENT, ());
                }
                noted = detected.map(|(exe, _)| exe.to_owned());
            }
            if let Err(mpsc::RecvTimeoutError::Disconnected) = wake.recv_timeout(GAMES_TICK) {
                return;
            }
            // Woken several times at once (settings changing quickly): look once.
            while wake.try_recv().is_ok() {}
        }
    });
}

/// The games Clipper detected and recorded, most recently seen first (src/seen_games.rs).
#[tauri::command]
fn list_seen_games(seen: tauri::State<SeenGames>) -> Vec<SeenGame> {
    seen.list()
}

#[tauri::command]
fn clear_seen_games(app: AppHandle, seen: tauri::State<SeenGames>) {
    seen.clear();
    let _ = app.emit(seen_games::CHANGED_EVENT, ());
}

/// Which list of games Clipper knows, and how many are in it (src/game_list.rs).
#[tauri::command]
fn get_game_list_info(known: tauri::State<KnownGames>) -> GameListInfo {
    known.info()
}

/// The input devices a microphone track can record.
#[tauri::command]
fn list_microphones() -> Result<Vec<InputDevice>, String> {
    list_input_devices()
}

/// Records a few seconds from the chosen microphone and cleans it at every voice isolation
/// strength, for Settings → Audio to play back (see [`voice_test`]).
#[tauri::command]
async fn test_voice(app: AppHandle) -> Result<VoiceTest, String> {
    let device = app
        .state::<AppState>()
        .settings
        .lock()
        .unwrap()
        .audio
        .microphone_device
        .clone();
    let data_dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let test = tauri::async_runtime::spawn_blocking(move || voice_test::run(device, &data_dir))
        .await
        .map_err(|e| format!("The test stopped: {e}"))??;
    let scope = app.asset_protocol_scope();
    for take in &test.takes {
        scope.allow_file(&take.path).map_err(|e| e.to_string())?;
    }
    Ok(test)
}

/// Each track's recent peak (0 to 1), in the order of the status's `tracks`, for meters.
#[tauri::command]
fn get_levels(state: tauri::State<AppState>) -> Vec<f32> {
    state.recorder.levels()
}

#[tauri::command]
async fn account_status(account: tauri::State<'_, Account>) -> Result<AccountStatus, String> {
    Ok(account.status().await)
}

/// Tells the upload queue and the results once a step signs in, so they use the session now.
fn signed_in(app: &AppHandle, result: Result<StepResult, String>) -> Result<StepResult, String> {
    if let Ok(StepResult::SignedIn) = result {
        app.state::<Clips>().retry_now();
        app.state::<ResultsState>().refresh();
    }
    result
}

#[tauri::command]
async fn sign_in(
    account: tauri::State<'_, Account>,
    app: AppHandle,
    email: String,
    password: String,
) -> Result<StepResult, String> {
    signed_in(&app, account.sign_in(email.trim(), &password).await)
}

#[tauri::command]
async fn sign_up(
    account: tauri::State<'_, Account>,
    app: AppHandle,
    email: String,
    password: String,
) -> Result<StepResult, String> {
    signed_in(&app, account.sign_up(email.trim(), &password).await)
}

#[tauri::command]
async fn verify_email(
    account: tauri::State<'_, Account>,
    app: AppHandle,
    email: String,
    code: String,
) -> Result<StepResult, String> {
    signed_in(&app, account.verify_email(email.trim(), code.trim()).await)
}

#[tauri::command]
async fn request_password_reset(
    account: tauri::State<'_, Account>,
    email: String,
) -> Result<StepResult, String> {
    account.request_password_reset(email.trim()).await
}

#[tauri::command]
async fn reset_password(
    account: tauri::State<'_, Account>,
    app: AppHandle,
    email: String,
    code: String,
    new_password: String,
) -> Result<StepResult, String> {
    let result = account
        .reset_password(email.trim(), code.trim(), &new_password)
        .await;
    signed_in(&app, result)
}

#[tauri::command]
async fn sign_out(
    account: tauri::State<'_, Account>,
    results: tauri::State<'_, ResultsState>,
) -> Result<(), String> {
    account.sign_out().await;
    results.refresh();
    Ok(())
}

/// Opens clipper-web in the browser to sign in there, and come back with **Open in Clipper**
/// (src/web_sign_in.rs).
#[tauri::command]
fn start_web_sign_in(app: AppHandle, sign_in: tauri::State<WebSignIn>) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let web_url = get_web_url().ok_or("This build of Clipper doesn't know where Clips is")?;
    let url = sign_in.start(&web_url, &variant::link_scheme(app.config()))?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| format!("couldn't open the browser: {e}"))
}

/// Where clipper-web is, which share links and Open in browser point at: `CLIPPER_WEB_URL` when
/// Clipper runs, else when it was built, else (in a debug build) clipper-web running locally.
/// Without one, the UI hides them.
#[tauri::command]
fn get_web_url() -> Option<String> {
    std::env::var("CLIPPER_WEB_URL")
        .ok()
        .or_else(|| option_env!("CLIPPER_WEB_URL").map(str::to_owned))
        .or_else(|| cfg!(debug_assertions).then(|| "http://localhost:4206".to_owned()))
        .map(|url| url.trim_end_matches('/').to_owned())
        .filter(|url| !url.is_empty())
}

/// Sends a request to clipper-service as the signed-in user, for UI that calls it directly.
#[tauri::command]
async fn send_service_request(
    proxy: tauri::State<'_, ServiceProxy>,
    account: tauri::State<'_, Account>,
    request: ServiceRequest,
) -> Result<ServiceResponse, String> {
    proxy.send(&account, request).await
}

/// What clipper-service has made of the clips sent, as last polled.
#[tauri::command]
fn get_results(results: tauri::State<ResultsState>) -> Results {
    results.latest()
}

/// The most recent clips and their uploads.
#[tauri::command]
fn list_clips(clips: tauri::State<Clips>) -> Result<ClipList, String> {
    clips.list()
}

/// The clips on this PC that haven't been uploaded, newest first, for the originals list.
#[tauri::command]
fn list_local_clips(app: AppHandle, clips: tauri::State<Clips>) -> Result<Vec<LocalClip>, String> {
    clips.local(&app)
}

/// Deletes a clip that hasn't been uploaded from this PC.
#[tauri::command]
fn delete_local_clip(app: AppHandle, clips: tauri::State<Clips>, id: i64) -> Result<(), String> {
    clips.delete_local(&app, id)
}

/// Cuts part of a clip on this PC into the library's `cuts` folder, without uploading anything.
#[tauri::command]
async fn cut_local_clip(app: AppHandle, id: i64, edit: LocalEdit) -> Result<LocalCut, String> {
    let cuts_dir = library::cuts(&library::root(
        &app.state::<AppState>().default_library,
        &app.state::<AppState>().settings.lock().unwrap(),
    ));
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Clips>().cut_local(&app, id, edit, &cuts_dir)
    })
    .await
    .map_err(|error| format!("Cutting stopped: {error}"))?
}

/// The cuts made on this PC, newest first.
#[tauri::command]
fn list_local_cuts(app: AppHandle, clips: tauri::State<Clips>) -> Result<Vec<LocalCut>, String> {
    clips.local_cuts(&app)
}

#[tauri::command]
fn delete_local_cut(app: AppHandle, clips: tauri::State<Clips>, id: i64) -> Result<(), String> {
    clips.delete_local_cut(&app, id)
}

/// Shows a cut made on this PC in Explorer.
#[tauri::command]
fn reveal_local_cut(clips: tauri::State<Clips>, id: i64) -> Result<(), String> {
    clips.reveal_local_cut(id)
}

/// Saves a copy of a clip on this PC where the user picks. False if the dialog's cancelled.
#[tauri::command]
async fn save_local_clip_as(app: AppHandle, id: i64) -> Result<bool, String> {
    let source = app.state::<Clips>().local_clip_path(id)?;
    save_copy_as(&app, source).await
}

/// Saves a copy of a cut made on this PC where the user picks. False if the dialog's cancelled.
#[tauri::command]
async fn save_local_cut_as(app: AppHandle, id: i64) -> Result<bool, String> {
    let source = app.state::<Clips>().local_cut_path(id)?;
    save_copy_as(&app, source).await
}

/// Asks where to save a copy of `source`, under its own name to start with, and copies it there.
/// The webview can't save a file it plays from the asset protocol, so Rust does. False if the
/// dialog's cancelled.
async fn save_copy_as(app: &AppHandle, source: PathBuf) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    if !source.is_file() {
        return Err(format!("{} isn't there anymore", source.display()));
    }
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Save a copy")
        .add_filter("MP4 video", &["mp4"]);
    if let Some(name) = source.file_name() {
        dialog = dialog.set_file_name(name.to_string_lossy());
    }
    let (send, receive) = tokio::sync::oneshot::channel();
    dialog.save_file(move |path| {
        let _ = send.send(path);
    });
    let Some(target) = receive
        .await
        .ok()
        .flatten()
        .and_then(|path| path.into_path().ok())
    else {
        return Ok(false);
    };
    // Saving it over itself would leave an empty file.
    if target == source {
        return Ok(true);
    }
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::copy(&source, &target)
            .map(|_| true)
            .map_err(|error| format!("Couldn't save {}: {error}", target.display()))
    })
    .await
    .map_err(|error| format!("Saving stopped: {error}"))?
}

/// Queues a clip to upload: one that wasn't, or whose upload failed.
#[tauri::command]
fn upload_clip(app: AppHandle, clips: tauri::State<Clips>, id: i64) -> Result<(), String> {
    clips.upload(&app, id)
}

/// Opens a folder in Explorer: one of the library's (made first if nothing's been saved there yet),
/// or another that's there, like the library folder before it was changed, where the clips saved
/// until then still are.
#[tauri::command]
fn open_folder(state: tauri::State<AppState>, path: String) -> Result<(), String> {
    let library = state.library();
    let path = PathBuf::from(path);
    let ours = [&library.root, &library.originals, &library.cuts]
        .into_iter()
        .any(|dir| Path::new(dir) == path);
    if !ours && !(path.is_absolute() && path.is_dir()) {
        return Err(format!("{} isn't there anymore", path.display()));
    }
    library::open_in_explorer(&path)
}

/// Asks for a folder, starting in `start`. `None` if the dialog's cancelled.
#[tauri::command]
async fn pick_folder(app: AppHandle, start: Option<String>) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Choose Clipper's library folder");
    if let Some(start) = start.map(PathBuf::from).filter(|dir| dir.is_dir()) {
        dialog = dialog.set_directory(start);
    }
    let (send, receive) = tokio::sync::oneshot::channel();
    dialog.pick_folder(move |folder| {
        let _ = send.send(folder);
    });
    receive
        .await
        .ok()
        .flatten()
        .and_then(|folder| folder.into_path().ok())
        .map(|folder| folder.display().to_string())
}

/// Whether there's a newer version, and how its download's going.
#[tauri::command]
fn get_update_status(updates: tauri::State<Updates>) -> UpdateStatus {
    updates.status()
}

#[tauri::command]
fn check_for_update(updates: tauri::State<Updates>) {
    updates.check_now();
}

/// Downloads the available update, with **Automatically download new updates** off.
#[tauri::command]
fn download_update(app: AppHandle) {
    updater::start_download(&app);
}

/// Installs the downloaded update, once a clip that's being written is: Clipper ends, and the
/// installer starts the new version. Returns only if it couldn't.
#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        wait_for_save(&app);
        updater::install(&app)
    })
    .await
    .map_err(|error| format!("Installing stopped: {error}"))?
}

/// Stops recording, before Clipper ends: by quitting, or the updater's installer ending it.
pub(crate) fn stop_recording(app: &AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        state.recorder.stop();
    }
}

#[tauri::command]
fn save_clip(app: AppHandle) {
    save_clip_in_background(&app);
}

/// A sound, so a save can be heard from inside a game.
fn beep(ok: bool) {
    use windows::Win32::System::Diagnostics::Debug::MessageBeep;
    use windows::Win32::UI::WindowsAndMessaging::{MB_ICONHAND, MB_OK};
    unsafe {
        let _ = MessageBeep(if ok { MB_OK } else { MB_ICONHAND });
    }
}

/// What a clip's file name starts with: the window's title, "Desktop", or "Clipper" if the
/// window has no title.
fn clip_name(source: Option<&CaptureSource>) -> String {
    library::file_stem(source.map_or("", CaptureSource::title), "Clipper")
}

/// Clears `AppState::saving` when dropped, so a save that panics doesn't leave it set and every
/// later save ignored.
struct SavingGuard<'a>(&'a Mutex<bool>);

impl Drop for SavingGuard<'_> {
    fn drop(&mut self) {
        // Even if a panic while it was held poisoned it.
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = false;
    }
}

fn save_clip_in_background(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        let guard = {
            let mut saving = state.saving.lock().unwrap_or_else(|e| e.into_inner());
            if *saving {
                return;
            }
            *saving = true;
            SavingGuard(&state.saving)
        };
        let source = state.recorder.status().source;
        let stem = format!(
            "{} {}",
            clip_name(source.as_ref()),
            chrono::Local::now().format("%Y-%m-%d %H-%M-%S")
        );
        let path = library::unused_path(&state.originals_dir(), &stem);
        let result = state.recorder.save_clip(&path);
        drop(guard);

        let event = match result {
            Ok(()) => {
                tracing::info!(path = %path.display(), "saved clip");
                beep(true);
                // The desktop isn't a game.
                let game = match &source {
                    Some(CaptureSource::Window(window)) => Some(window.title.trim()),
                    _ => None,
                }
                .filter(|title| !title.is_empty());
                let upload = state.settings.lock().unwrap().uploads.enabled;
                app.state::<Clips>().add(&app, &path, game, upload);
                (
                    "clip-saved",
                    ClipEvent {
                        path: Some(path.display().to_string()),
                        error: None,
                    },
                )
            }
            Err(e) => {
                tracing::error!(error = %e, "couldn't save clip");
                beep(false);
                // The window says why, but only to someone looking at it.
                if !tray::main_focused(&app) {
                    tray::notify(&app, "Couldn't save the clip", &e);
                }
                (
                    "clip-failed",
                    ClipEvent {
                        path: None,
                        error: Some(e),
                    },
                )
            }
        };
        let _ = app.emit(event.0, event.1);
    });
}

/// Keeps the tray and the upload queue in step with the recorder.
fn follow_recorder(app: AppHandle) {
    std::thread::spawn(move || {
        loop {
            let state = app.state::<AppState>();
            let status = state.recorder.status();
            // A game picked (or pinned) is being played, even between runs (a retry after an
            // error): uploads wait until it's no longer recorded. The desktop or any other
            // window doesn't hold them up. Settings before targets, as everywhere.
            let known = app.state::<KnownGames>().current();
            let (mode, playing) = {
                let settings = state.settings.lock().unwrap();
                let targets = state.targets.lock().unwrap();
                let games = Games {
                    settings: &settings.games,
                    known: &known,
                };
                let playing = games::is_game(targets.wanted().as_ref(), games);
                (targets.mode(), playing)
            };
            app.state::<Clips>().set_playing(&app, playing);
            // A game by its name in the list, not its window's title.
            let title = match &mode {
                Some(Mode::Game { name }) => Some(name.as_str()),
                _ => status.source.as_ref().map(CaptureSource::title),
            };
            app.state::<Tray>().show(TrayStatus::new(
                status.recording,
                title,
                status.source.is_some(),
            ));
            std::thread::sleep(Duration::from_secs(1));
        }
    });
}

fn on_tray_menu(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        tray::item::SAVE => save_clip_in_background(app),
        tray::item::FOLDER => {
            if let Err(error) = library::open_in_explorer(&app.state::<AppState>().originals_dir())
            {
                tracing::error!(error, "couldn't open the originals folder");
            }
        }
        tray::item::SHOW => tray::show_main(app),
        tray::item::QUIT => quit(app),
        _ => {}
    }
}

/// Ends Clipper, once a clip that's being written is (or `QUIT_WAIT` has passed).
fn quit(app: &AppHandle) {
    let app = app.clone();
    // Off the main thread, which a save's notification or event may need.
    std::thread::spawn(move || {
        wait_for_save(&app);
        app.exit(0);
    });
}

/// Waits for a clip that's being written, so it isn't left half-written (up to `QUIT_WAIT`).
fn wait_for_save(app: &AppHandle) {
    let state = app.state::<AppState>();
    let deadline = std::time::Instant::now() + QUIT_WAIT;
    while *state.saving.lock().unwrap_or_else(|e| e.into_inner())
        && std::time::Instant::now() < deadline
    {
        std::thread::sleep(Duration::from_millis(50));
    }
}

pub fn run() {
    // rustls needs a crypto provider picked for the process when more than one is built in, so pick
    // the one reqwest already brings in, before anything connects.
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,clipper_desktop_lib=debug,clipper_capture=debug".into()),
        )
        .init();

    let context = tauri::generate_context!();
    let variant = Variant::of(context.config());

    let app = tauri::Builder::default()
        // First, so a second launch hands over before setting anything else up.
        // With its `deep-link` feature, a second launch's clipper:// link reaches the deep-link
        // plugin's handler here, rather than only showing the window.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_main(app)
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            // Not its visibility: the window's shown when it's opened, wherever it was left.
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                // The save shortcut is the only one registered (see src/save_shortcut.rs).
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        save_clip_in_background(app);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let paths = app.path();
            let default_library = paths.video_dir()?.join(variant.library_folder());
            // Recording and saving used to go through ffmpeg, in a folder of files that can still
            // be there.
            let buffer = paths.app_local_data_dir()?.join("buffer");
            match std::fs::remove_dir_all(&buffer) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                    tracing::warn!(error = %e, path = %buffer.display(), "couldn't remove the old buffer")
                }
                _ => {}
            }
            // Settings were in a file of Rust's own before they moved to the UI's store.
            let legacy = paths.app_config_dir()?.join("settings.json");
            match std::fs::remove_file(&legacy) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                    tracing::warn!(error = %e, path = %legacy.display(), "couldn't remove old settings")
                }
                _ => {}
            }
            let settings = settings::from_store(
                app.store(settings::STORE_FILE)
                    .ok()
                    .and_then(|store| store.get(settings::STORE_KEY)),
            );
            let at_startup = startup::launched_at_startup();
            tracing::info!(library = ?library::folders(&default_library, &settings), ?settings, ?variant, at_startup, "starting Clipper");
            sync_startup(app.handle(), settings.general.startup);
            // Before the window's made, so it opens in it.
            app.set_theme(settings.general.theme.for_app());
            let open_window = startup::opens_window(settings.general.startup, at_startup);

            // Only release builds have the updater's config (see src/updater.rs).
            if app.config().plugins.0.contains_key("updater") {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            app.manage(Updates::new(app.handle(), &settings.updates)?);
            // Before anything starts: an update downloaded before Clipper was last closed installs
            // now, which ends Clipper and starts the new version.
            updater::install_pending(app.handle());

            let (wake_games, games_woken) = mpsc::channel();
            let recorder = Recorder::start(
                RecorderConfig {
                    window: settings.video.clip_duration(),
                    framerate: 60,
                    video_bitrate: 30_000_000,
                    normalize_sources: settings.audio.normalize_volume,
                    voice_isolation: settings.audio.voice_isolation(),
                },
                // Nothing until the games detector first looks, right after this.
                None,
                Vec::new(),
                settings.video.max_height,
            );
            app.manage(Account::new(app.handle().clone()));
            app.manage(WebSignIn::default());
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                web_sign_in::register(app.handle());
                let handle = app.handle().clone();
                app.deep_link()
                    .on_open_url(move |event| web_sign_in::open_urls(&handle, event.urls()));
            }
            app.manage(ServiceProxy::new());
            app.manage(Clips::open(
                &paths.app_local_data_dir()?.join("clips.sqlite3"),
            )?);
            clips::start_worker(app.handle().clone());
            app.manage(ResultsState::new());
            results::start(app.handle().clone());
            #[cfg(debug_assertions)]
            dev::auto_sign_in(app.handle());
            app.manage(KnownGames::load(&paths.app_local_data_dir()?));
            app.manage(SeenGames::open(&paths.app_local_data_dir()?));
            // Before the games detector starts, whose recording notice shows it.
            let save_shortcut = SaveShortcut::new(
                app.handle(),
                variant.save_shortcut(),
                settings.general.save_shortcut.as_deref(),
            );
            let shortcut_label = save_shortcut.label();
            app.manage(save_shortcut);
            app.manage(AppState {
                recorder,
                default_library,
                settings: Mutex::new(settings),
                targets: Mutex::default(),
                wake_games: Mutex::new(wake_games),
                saving: Mutex::new(false),
            });
            follow_games(app.handle().clone(), games_woken);
            {
                // A newer list of games applies right away.
                let handle = app.handle().clone();
                game_list::start(app.handle().clone(), move || {
                    let _ = handle.state::<AppState>().wake_games.lock().unwrap().send(());
                });
            }

            app.manage(Tray::create(app.handle(), &shortcut_label, on_tray_menu)?);
            follow_recorder(app.handle().clone());
            notice::follow(app.handle().clone());
            updater::start(app.handle().clone());
            // tauri.conf.json doesn't make the window (`create: false`), so it's made the same way
            // whether it's the first time or it was closed. Started minimized at sign-in, it's
            // left to the tray until it's opened.
            if open_window {
                tray::show_main(app.handle());
            }
            Ok(())
        })
        .on_page_load(|webview, _| {
            // As below: a page that's just loading isn't picking a shortcut.
            if webview.label() == tray::MAIN {
                webview
                    .state::<SaveShortcut>()
                    .resume(webview.app_handle());
            }
        })
        .on_window_event(|window, event| {
            // Coming back to the window shows where the clips are now, not at the last poll.
            if let WindowEvent::Focused(true) = event {
                window.state::<ResultsState>().refresh();
            }
            // In case the UI went away while a shortcut was being picked, without giving it back.
            if window.label() == tray::MAIN
                && matches!(event, WindowEvent::Focused(false) | WindowEvent::Destroyed)
            {
                window
                    .state::<SaveShortcut>()
                    .resume(window.app_handle());
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<AppState>();
                let keep_loaded = state.settings.lock().unwrap().general.keep_window_loaded;
                let shortcut = window.state::<SaveShortcut>().label();
                tray::on_close_requested(window, api, keep_loaded, &shortcut);
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_status,
            list_capture_windows,
            set_pin,
            apply_settings,
            save_shortcut::set_save_shortcut,
            save_shortcut::pause_save_shortcut,
            save_shortcut::resume_save_shortcut,
            list_seen_games,
            clear_seen_games,
            get_game_list_info,
            get_levels,
            list_microphones,
            test_voice,
            save_clip,
            list_clips,
            list_local_clips,
            delete_local_clip,
            cut_local_clip,
            list_local_cuts,
            delete_local_cut,
            reveal_local_cut,
            save_local_clip_as,
            save_local_cut_as,
            upload_clip,
            get_results,
            account_status,
            sign_in,
            sign_up,
            verify_email,
            request_password_reset,
            reset_password,
            sign_out,
            #[cfg(debug_assertions)]
            dev::dev_info,
            #[cfg(debug_assertions)]
            dev::dev_sign_in,
            #[cfg(debug_assertions)]
            dev::dev_sign_out,
            start_web_sign_in,
            send_service_request,
            get_web_url,
            open_folder,
            pick_folder,
            get_update_status,
            check_for_update,
            download_update,
            install_update
        ])
        .build(context)
        .expect("error while building Clipper");

    app.run(|app, event| match event {
        // The last window closing leaves Clipper in the tray. Only Quit (`exit`, with a code)
        // ends it.
        RunEvent::ExitRequested {
            code: None, api, ..
        } => api.prevent_exit(),
        RunEvent::Exit => stop_recording(app),
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clears_the_saving_flag_when_a_save_panics() {
        let saving = Mutex::new(true);
        let result = std::panic::catch_unwind(|| {
            let _guard = SavingGuard(&saving);
            panic!("save failed");
        });
        assert!(result.is_err());
        assert!(!*saving.lock().unwrap_or_else(|e| e.into_inner()));
    }
}
