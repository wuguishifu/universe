//! The tray icon, and the main window's life around it. Clipper keeps recording with no window
//! open: closing the window leaves it in the tray, and only the tray's Quit ends it.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::image::Image;
use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, CloseRequestApi, Emitter, Manager, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_store::StoreExt;

use crate::settings;

/// The main window's label, as in tauri.conf.json.
pub const MAIN: &str = "main";
/// WebView2's arguments, for every webview: ones that share a data folder can't be opened with
/// different arguments. Setting any replaces wry's defaults, so those are repeated here.
///
/// Turning `AudioServiceOutOfProcess` off is what gives Clipper's window sound when it's shared in
/// Discord. Apps like it capture a window's process and those under it, but Windows misses
/// WebView2's audio service, two levels down. Off, the audio plays from WebView2's main process,
/// which is captured, but outside the audio service's sandbox.
pub const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,AudioServiceOutOfProcess --autoplay-policy=no-user-gesture-required";
/// Sent to the main window when it's hidden or shown, so the UI stops polling while hidden.
const VISIBILITY_EVENT: &str = "window-visibility";
/// Set in the settings' store once the "still running" notice has been shown.
const NOTICE_KEY: &str = "tray:noticeShown";
/// The longest a window title is shown in the tray before it's cut short.
const TITLE_CHARS: usize = 40;
/// Set while the main window's being made, so a second click meanwhile doesn't make another.
static OPENING: AtomicBool = AtomicBool::new(false);

/// The tray menu's items, by ID.
pub mod item {
    pub const SAVE: &str = "save";
    pub const FOLDER: &str = "folder";
    pub const SHOW: &str = "show";
    pub const QUIT: &str = "quit";
}

/// What the tray says about recording.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TrayStatus {
    /// Recording the window with this title (if it has one).
    Recording(Option<String>),
    /// Something's picked, but it isn't being recorded (it's starting, or failed).
    NotRecording,
    /// Nothing to record: no game is running, and the desktop isn't recorded without one.
    NoWindow,
}

impl TrayStatus {
    pub fn new(recording: bool, window_title: Option<&str>, has_window: bool) -> Self {
        if recording {
            let title = window_title
                .map(str::trim)
                .filter(|title| !title.is_empty())
                .map(shorten);
            Self::Recording(title)
        } else if has_window {
            Self::NotRecording
        } else {
            Self::NoWindow
        }
    }

    /// The menu's first line.
    fn menu_text(&self) -> String {
        match self {
            Self::Recording(Some(title)) => format!("Recording · {title}"),
            Self::Recording(None) => "Recording".into(),
            Self::NotRecording => "Not recording".into(),
            Self::NoWindow => "Not recording: waiting for a game".into(),
        }
    }

    /// What hovering the icon shows, for the app called `name` (Clipper, or Clipper Dev).
    fn tooltip(&self, name: &str) -> String {
        match self {
            Self::Recording(Some(title)) => format!("{name}: recording {title}"),
            Self::Recording(None) => format!("{name}: recording"),
            Self::NotRecording => format!("{name}: not recording"),
            Self::NoWindow => format!("{name}: waiting for a game"),
        }
    }

    fn recording(&self) -> bool {
        matches!(self, Self::Recording(_))
    }
}

/// `title`, cut to `TITLE_CHARS` with an ellipsis if it's longer.
fn shorten(title: &str) -> String {
    if title.chars().count() <= TITLE_CHARS {
        return title.into();
    }
    let cut: String = title.chars().take(TITLE_CHARS - 1).collect();
    format!("{}…", cut.trim_end())
}

fn save_text(shortcut: &str) -> String {
    format!("Save clip ({shortcut})")
}

pub struct Tray {
    icon: TrayIcon,
    status: MenuItem<tauri::Wry>,
    save: MenuItem<tauri::Wry>,
    recording_icon: Image<'static>,
    idle_icon: Image<'static>,
    /// The app's name, from its config: Clipper, or Clipper Dev.
    name: String,
    /// What the tray shows now, so it's only changed when that does.
    shown: Mutex<Option<TrayStatus>>,
}

impl Tray {
    /// Adds the tray icon. `shortcut` is the save shortcut, shown next to Save clip.
    pub fn create(
        app: &AppHandle,
        shortcut: &str,
        on_menu: impl Fn(&AppHandle, MenuEvent) + Send + Sync + 'static,
    ) -> tauri::Result<Self> {
        let recording_icon = app
            .default_window_icon()
            .cloned()
            .ok_or_else(|| tauri::Error::AssetNotFound("the app's icon".into()))?
            .to_owned();
        let idle_icon = greyed(&recording_icon);
        let name = app.package_info().name.clone();

        let status = TrayStatus::NoWindow;
        let status_item = MenuItem::new(app, status.menu_text(), false, None::<&str>)?;
        let save = MenuItem::with_id(app, item::SAVE, save_text(shortcut), false, None::<&str>)?;
        let menu = Menu::with_items(
            app,
            &[
                &status_item,
                &PredefinedMenuItem::separator(app)?,
                &save,
                &MenuItem::with_id(
                    app,
                    item::FOLDER,
                    "Open originals folder",
                    true,
                    None::<&str>,
                )?,
                &PredefinedMenuItem::separator(app)?,
                &MenuItem::with_id(app, item::SHOW, format!("Show {name}"), true, None::<&str>)?,
                &MenuItem::with_id(app, item::QUIT, format!("Quit {name}"), true, None::<&str>)?,
            ],
        )?;
        let icon = TrayIconBuilder::with_id("clipper")
            .icon(idle_icon.clone())
            .tooltip(status.tooltip(&name))
            .menu(&menu)
            // Left-click opens the window; the menu is on right-click.
            .show_menu_on_left_click(false)
            .on_menu_event(on_menu)
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    show_main(tray.app_handle());
                }
            })
            .build(app)?;

        Ok(Self {
            icon,
            status: status_item,
            save,
            recording_icon,
            idle_icon,
            name,
            shown: Mutex::new(Some(status)),
        })
    }

    /// Shows another save shortcut next to Save clip.
    pub fn set_shortcut(&self, shortcut: &str) {
        let _ = self.save.set_text(save_text(shortcut));
    }

    /// Shows `status`, if it isn't already.
    pub fn show(&self, status: TrayStatus) {
        let mut shown = self.shown.lock().unwrap();
        if shown.as_ref() == Some(&status) {
            return;
        }
        let recording = status.recording();
        let _ = self.status.set_text(status.menu_text());
        let _ = self.save.set_enabled(recording);
        let _ = self.icon.set_tooltip(Some(status.tooltip(&self.name)));
        if shown.as_ref().map(TrayStatus::recording) != Some(recording) {
            let icon = if recording {
                &self.recording_icon
            } else {
                &self.idle_icon
            };
            let _ = self.icon.set_icon(Some(icon.clone()));
        }
        *shown = Some(status);
    }
}

/// The icon in grey and faded, for when nothing's recording.
fn greyed(icon: &Image<'_>) -> Image<'static> {
    let mut rgba = icon.rgba().to_vec();
    for pixel in rgba.as_chunks_mut::<4>().0 {
        let [r, g, b, a] = pixel.map(f32::from);
        let luma = (0.299 * r + 0.587 * g + 0.114 * b) as u8;
        *pixel = [luma, luma, luma, (a * 0.6) as u8];
    }
    Image::new_owned(rgba, icon.width(), icon.height())
}

/// Shows the main window and brings it to the front, making it again if it was closed.
pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        reveal(&window);
        return;
    }
    let Some(config) = app.config().app.windows.iter().find(|w| w.label == MAIN) else {
        tracing::error!("tauri.conf.json has no main window");
        return;
    };
    if OPENING.swap(true, Ordering::AcqRel) {
        return;
    }
    let (app, config) = (app.clone(), config.clone());
    // Making a window from the main thread (a tray click, a menu item) deadlocks on Windows: the
    // webview waits on the event loop that's waiting on it.
    std::thread::spawn(move || {
        let built = WebviewWindowBuilder::from_config(&app, &config)
            .and_then(|b| b.additional_browser_args(BROWSER_ARGS).build());
        // Once it's built, `get_webview_window` finds it, so the flag isn't needed after this.
        OPENING.store(false, Ordering::Release);
        match built {
            Ok(window) => reveal(&window),
            Err(e) => tracing::error!(error = %e, "couldn't open the window"),
        }
    });
}

fn reveal(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.emit(VISIBILITY_EVENT, true);
}

/// Whether the user can see the main window and is using it.
pub fn main_focused(app: &AppHandle) -> bool {
    app.get_webview_window(MAIN).is_some_and(|window| {
        window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false)
    })
}

/// Closing the main window leaves Clipper in the tray. With `keep_loaded` the window is only
/// hidden, so it opens again as it was; otherwise it's closed, and its webview's memory freed.
pub fn on_close_requested(
    window: &tauri::Window,
    api: &CloseRequestApi,
    keep_loaded: bool,
    shortcut: &str,
) {
    if window.label() != MAIN {
        return;
    }
    if keep_loaded {
        api.prevent_close();
        let _ = window.hide();
        let _ = window.emit(VISIBILITY_EVENT, false);
    }
    still_running_notice(window.app_handle(), shortcut);
}

/// Says, the first time the window's closed, that Clipper is still running.
fn still_running_notice(app: &AppHandle, shortcut: &str) {
    let Ok(store) = app.store(settings::STORE_FILE) else {
        return;
    };
    if store.get(NOTICE_KEY).and_then(|v| v.as_bool()) == Some(true) {
        return;
    }
    notify(
        app,
        &format!("{} is still running", app.package_info().name),
        &format!("It keeps recording from the tray. Press {shortcut} to save a clip."),
    );
    store.set(NOTICE_KEY, true);
    if let Err(e) = store.save() {
        tracing::warn!(error = %e, "couldn't save that the tray notice was shown");
    }
}

/// A Windows notification.
pub fn notify(app: &AppHandle, title: &str, body: &str) {
    if let Err(e) = app.notification().builder().title(title).body(body).show() {
        tracing::warn!(error = %e, "couldn't show a notification");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_what_is_recorded() {
        let status = TrayStatus::new(true, Some(" VALORANT "), true);
        assert_eq!(status.menu_text(), "Recording · VALORANT");
        assert_eq!(status.tooltip("Clipper"), "Clipper: recording VALORANT");
        assert_eq!(
            status.tooltip("Clipper Dev"),
            "Clipper Dev: recording VALORANT"
        );
        assert_eq!(
            TrayStatus::new(true, Some(""), true).menu_text(),
            "Recording"
        );
        assert_eq!(
            TrayStatus::new(false, Some("VALORANT"), true),
            TrayStatus::NotRecording
        );
        assert_eq!(
            TrayStatus::new(false, None, false).menu_text(),
            "Not recording: waiting for a game"
        );
    }

    #[test]
    fn cuts_long_titles_short() {
        let long = "A".repeat(100);
        let TrayStatus::Recording(Some(title)) = TrayStatus::new(true, Some(&long), true) else {
            panic!("expected a title");
        };
        assert_eq!(title.chars().count(), TITLE_CHARS);
        assert!(title.ends_with('…'));
        assert_eq!(shorten("VALORANT"), "VALORANT");
    }

    #[test]
    fn greys_the_icon() {
        let icon = Image::new_owned(vec![255, 0, 0, 255, 0, 0, 255, 100], 2, 1);
        let grey = greyed(&icon);
        let px = grey.rgba();
        assert!(px[0] == px[1] && px[1] == px[2]);
        assert!(px[4] == px[5] && px[5] == px[6]);
        assert_eq!(px[3], 153);
        assert_eq!(px[7], 60);
    }
}
