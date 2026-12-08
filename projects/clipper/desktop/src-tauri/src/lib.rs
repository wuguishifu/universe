mod account;
mod clips;
mod results;
mod service_proxy;
mod settings;
mod tray;

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use account::{Account, AccountStatus, StepResult};
use clipper_capture::{
    AudioSource, CaptureSource, InputDevice, Recorder, RecorderConfig, TrackState, VideoState,
    WindowInfo, list_input_devices, list_windows,
};
use clips::{ClipList, Clips};
use results::{Results, ResultsState};
use serde::Serialize;
use service_proxy::{ServiceProxy, ServiceRequest, ServiceResponse};
use settings::{Settings, tracks_for};
use tauri::menu::MenuEvent;
use tauri::{AppHandle, Emitter, Manager, RunEvent, WindowEvent};
use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_store::StoreExt;
use tauri_plugin_window_state::StateFlags;
use tray::{Tray, TrayStatus};

/// How far back a clip can go.
const BUFFER: Duration = Duration::from_secs(120);
/// Saves a clip from anywhere, including from inside a game.
const SAVE_SHORTCUT: (Modifiers, Code, &str) = (Modifiers::ALT, Code::F9, "Alt+F9");
/// How long Quit waits for a clip that's being written, so it isn't left half-written.
const QUIT_WAIT: Duration = Duration::from_secs(5);

struct AppState {
    recorder: Recorder,
    clips_dir: PathBuf,
    settings: Mutex<Settings>,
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
    tracks: Vec<AudioSource>,
    /// Each track's state, in the order of `tracks`.
    track_states: Vec<TrackState>,
    buffered_seconds: f64,
    /// What the video shows; `None` when not recording.
    video_state: Option<VideoState>,
    last_error: Option<String>,
    clips_dir: String,
    shortcut: &'static str,
}

/// Sent to the UI as `clip-saved` or `clip-failed`. Mirrored by `ClipEvent` in commands.ts.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ClipEvent {
    path: Option<String>,
    error: Option<String>,
}

#[tauri::command]
fn get_status(state: tauri::State<AppState>) -> Status {
    let recorder = state.recorder.status();
    Status {
        version: env!("CARGO_PKG_VERSION"),
        buffer_seconds: BUFFER.as_secs(),
        recording: recorder.recording,
        source: recorder.source,
        tracks: recorder.tracks,
        track_states: recorder.track_states,
        buffered_seconds: recorder.buffered_seconds,
        video_state: recorder.video_state,
        last_error: recorder.last_error,
        clips_dir: state.clips_dir.display().to_string(),
        shortcut: SAVE_SHORTCUT.2,
    }
}

#[tauri::command]
fn list_capture_windows() -> Vec<WindowInfo> {
    list_windows()
}

/// Switches what's recorded. The buffer starts over.
#[tauri::command]
fn set_source(state: tauri::State<AppState>, source: Option<CaptureSource>) {
    // Held until the recorder has the new pair, so `apply_settings` can't interleave and leave
    // it with a stale source or stale tracks.
    let settings = state.settings.lock().unwrap();
    let tracks = tracks_for(source.as_ref(), &settings);
    state
        .recorder
        .set_capture(source, tracks, settings.video.max_height);
}

/// The UI's settings, sent whenever they change (and once they're loaded). If that changes the
/// tracks or the resolution, the buffer starts over.
#[tauri::command]
fn apply_settings(state: tauri::State<AppState>, settings: Settings) {
    // Held while the source is read and the new pair applied: see `set_source`.
    let mut current = state.settings.lock().unwrap();
    let source = state.recorder.status().source;
    let tracks = tracks_for(source.as_ref(), &settings);
    let max_height = settings.video.max_height;
    *current = settings;
    state.recorder.set_capture(source, tracks, max_height);
}

/// The input devices a microphone track can record.
#[tauri::command]
fn list_microphones() -> Result<Vec<InputDevice>, String> {
    list_input_devices()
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

/// Queues a clip to upload: one that wasn't, or whose upload failed.
#[tauri::command]
fn upload_clip(app: AppHandle, clips: tauri::State<Clips>, id: i64) -> Result<(), String> {
    clips.upload(&app, id)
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
    let title = source.map_or("", CaptureSource::title);
    let name: String = title
        .chars()
        // Characters Windows doesn't allow in file names.
        .filter(|c| !"<>:\"/\\|?*".contains(*c) && !c.is_control())
        .take(60)
        .collect();
    match name.trim() {
        "" => "Clipper".into(),
        name => name.into(),
    }
}

/// `<stem>.mp4` in `dir`, or `<stem> (2).mp4`, `<stem> (3).mp4`… if it's taken, so a clip saved
/// in the same second as the last one doesn't overwrite it. (Saves run one at a time.)
fn unused_path(dir: &std::path::Path, stem: &str) -> PathBuf {
    let mut path = dir.join(format!("{stem}.mp4"));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{stem} ({n}).mp4"));
        n += 1;
    }
    path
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
        let path = unused_path(&state.clips_dir, &stem);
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
                let automatic = state.settings.lock().unwrap().uploads.automatic;
                app.state::<Clips>().add(&app, &path, game, automatic);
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
            let status = app.state::<AppState>().recorder.status();
            // A window picked is a game being played, even between runs (a retry after an error):
            // uploads wait until it's closed (or unpicked).
            app.state::<Clips>()
                .set_recording(&app, status.source.is_some());
            let title = status.source.as_ref().map(CaptureSource::title);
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
            let dir = &app.state::<AppState>().clips_dir;
            let opened = std::fs::create_dir_all(dir)
                .and_then(|()| std::process::Command::new("explorer").arg(dir).spawn());
            if let Err(e) = opened {
                tracing::error!(error = %e, path = %dir.display(), "couldn't open the clips folder");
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
        let state = app.state::<AppState>();
        let deadline = std::time::Instant::now() + QUIT_WAIT;
        while *state.saving.lock().unwrap_or_else(|e| e.into_inner())
            && std::time::Instant::now() < deadline
        {
            std::thread::sleep(Duration::from_millis(50));
        }
        app.exit(0);
    });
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

    let shortcut = Shortcut::new(Some(SAVE_SHORTCUT.0), SAVE_SHORTCUT.1);

    let app = tauri::Builder::default()
        // First, so a second launch hands over before setting anything else up.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_main(app)
        }))
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            // Not its visibility: the window's shown when it's opened, wherever it was left.
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, pressed, event| {
                    if pressed == &shortcut && event.state() == ShortcutState::Pressed {
                        save_clip_in_background(app);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let paths = app.path();
            let clips_dir = paths.video_dir()?.join("Clipper");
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
            tracing::info!(clips = %clips_dir.display(), ?settings, "starting Clipper");

            let recorder = Recorder::start(
                RecorderConfig {
                    window: BUFFER,
                    framerate: 60,
                    video_bitrate: 30_000_000,
                },
                // Nothing until the UI picks a window.
                None,
                Vec::new(),
                settings.video.max_height,
            );
            app.manage(Account::new(app.handle().clone()));
            app.manage(ServiceProxy::new());
            app.manage(Clips::open(
                &paths.app_local_data_dir()?.join("clips.sqlite3"),
            )?);
            clips::start_worker(app.handle().clone());
            app.manage(ResultsState::new());
            results::start(app.handle().clone());
            app.manage(AppState {
                recorder,
                clips_dir,
                settings: Mutex::new(settings),
                saving: Mutex::new(false),
            });

            use tauri_plugin_global_shortcut::GlobalShortcutExt;
            if let Err(e) = app.global_shortcut().register(shortcut) {
                tracing::error!(error = %e, shortcut = SAVE_SHORTCUT.2, "couldn't register the save shortcut");
            }

            app.manage(Tray::create(app.handle(), SAVE_SHORTCUT.2, on_tray_menu)?);
            follow_recorder(app.handle().clone());
            // tauri.conf.json doesn't make the window (`create: false`), so it's made the same way
            // whether it's the first time or it was closed.
            tray::show_main(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            // Coming back to the window shows where the clips are now, not at the last poll.
            if let WindowEvent::Focused(true) = event {
                window.state::<ResultsState>().refresh();
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let keep_loaded = window
                    .state::<AppState>()
                    .settings
                    .lock()
                    .unwrap()
                    .general
                    .keep_window_loaded;
                tray::on_close_requested(window, api, keep_loaded, SAVE_SHORTCUT.2);
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_status,
            list_capture_windows,
            set_source,
            apply_settings,
            get_levels,
            list_microphones,
            save_clip,
            list_clips,
            upload_clip,
            get_results,
            account_status,
            sign_in,
            sign_up,
            verify_email,
            request_password_reset,
            reset_password,
            sign_out,
            send_service_request,
            get_web_url
        ])
        .build(tauri::generate_context!())
        .expect("error while building Clipper");

    app.run(|app, event| match event {
        // The last window closing leaves Clipper in the tray. Only Quit (`exit`, with a code)
        // ends it.
        RunEvent::ExitRequested {
            code: None, api, ..
        } => api.prevent_exit(),
        RunEvent::Exit => app.state::<AppState>().recorder.stop(),
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_reuses_a_clip_name() {
        let dir = std::env::temp_dir().join(format!("clipper-names-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = unused_path(&dir, "Clipper 2026-12-05 20-00-00");
        assert_eq!(first, dir.join("Clipper 2026-12-05 20-00-00.mp4"));
        std::fs::write(&first, b"").unwrap();
        let second = unused_path(&dir, "Clipper 2026-12-05 20-00-00");
        assert_eq!(second, dir.join("Clipper 2026-12-05 20-00-00 (2).mp4"));
        std::fs::write(&second, b"").unwrap();
        assert_eq!(
            unused_path(&dir, "Clipper 2026-12-05 20-00-00"),
            dir.join("Clipper 2026-12-05 20-00-00 (3).mp4")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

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
