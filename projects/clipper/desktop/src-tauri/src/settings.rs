//! The user's settings.
//!
//! The UI owns them: they're a Redux slice, saved by redux-persist into a Tauri store file. Rust
//! reads that file once at launch, so recording starts with the right tracks before the UI has
//! loaded (or without it), and is sent every change after that by the UI (`apply_settings`).

use std::time::Duration;

use clipper_capture::voice::Strength;
use clipper_capture::{AudioSource, CaptureSource};
use serde::Deserialize;

/// The store file, in the app's data folder (`%APPDATA%\dev.wuguishifu.clipper`).
pub const STORE_FILE: &str = "preferences.json";
/// The key redux-persist keeps the settings slice under.
pub const STORE_KEY: &str = "persist:settings";

/// The shortest a clip can be set to go back. Mirrored by `MIN_CLIP_SECONDS` in
/// src/modules/settings/lib/clip-duration.ts.
pub const MIN_CLIP_SECONDS: u32 = 10;
/// The longest, and the default. Mirrored by `MAX_CLIP_SECONDS` there.
pub const MAX_CLIP_SECONDS: u32 = 120;

/// Mirrors the settings slice in src/modules/settings/store/settings-slice.ts. Fields the UI keeps
/// that Rust doesn't need (and redux-persist's own `_persist`) are ignored; missing ones take their
/// defaults.
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub audio: AudioSettings,
    pub video: VideoSettings,
    pub uploads: UploadSettings,
    pub general: GeneralSettings,
    pub games: GameSettings,
    pub library: LibrarySettings,
    pub updates: UpdateSettings,
    pub notice: NoticeSettings,
}

/// The notice shown over a game when it starts recording (see crate::notice).
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NoticeSettings {
    pub enabled: bool,
    /// Where on the game's monitor it shows.
    pub corner: Corner,
}

/// A corner of the screen.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Corner {
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
}

impl Corner {
    pub fn is_left(self) -> bool {
        matches!(self, Self::TopLeft | Self::BottomLeft)
    }

    pub fn is_bottom(self) -> bool {
        matches!(self, Self::BottomLeft | Self::BottomRight)
    }
}

impl Default for NoticeSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            corner: Corner::TopRight,
        }
    }
}

/// How Clipper updates itself (see crate::updater).
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UpdateSettings {
    /// Downloads a new version as soon as it's found. Installing it still waits to be asked, or
    /// for the next launch.
    pub auto_download: bool,
    /// Updates to every change's release, not only the stable ones.
    pub prereleases: bool,
}

impl Default for UpdateSettings {
    fn default() -> Self {
        Self {
            auto_download: true,
            prereleases: false,
        }
    }
}

/// Where clips are saved (see crate::library).
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LibrarySettings {
    /// The library folder, with `originals` and `cuts` in it; `None` for `Videos\Clipper`.
    pub folder: Option<String>,
}

/// What's recorded when nothing's pinned: a game while one's running (one from `list`, or with
/// `detect` on, one Clipper knows: see crate::game_list), else the desktop if `record_desktop` is
/// on (see crate::games).
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GameSettings {
    /// The user's own choices, which come before what Clipper knows.
    pub list: Vec<Game>,
    /// Records the games Clipper knows, as well as the user's.
    pub detect: bool,
    pub record_desktop: bool,
}

impl Default for GameSettings {
    fn default() -> Self {
        Self {
            list: Vec::new(),
            detect: true,
            record_desktop: true,
        }
    }
}

/// A program the user has chosen to record, or never to, whenever it's running.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    /// Its executable's file name, e.g. `VALORANT-Win64-Shipping.exe`, matched case aside.
    pub exe: String,
    /// What to call it.
    pub name: String,
    /// Games added before there was a choice were all recorded.
    #[serde(default)]
    pub mode: GameMode,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GameMode {
    #[default]
    Record,
    /// Never recorded, even when Clipper knows it as a game.
    Ignore,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GeneralSettings {
    /// Closing the window only hides it, so it opens again as it was. Off, closing it frees its
    /// webview's memory, and it loads again when opened.
    pub keep_window_loaded: bool,
    /// Whether Clipper starts when the user signs in to Windows, and if so whether it opens its
    /// window or stays in the tray (see crate::startup).
    pub startup: Startup,
    pub theme: Theme,
    /// The shortcut that saves a clip, like `Alt+F9`; `None` for the build's default. Only read at
    /// launch: a change goes through `set_save_shortcut` (see crate::save_shortcut).
    pub save_shortcut: Option<String>,
}

/// "Appearance": light or dark, or whichever Windows is set to.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Theme {
    #[default]
    System,
    Light,
    Dark,
}

impl Theme {
    /// The theme for Tauri to use; `None` follows Windows. Set on the app rather than the main
    /// window: its windows' webviews share one color scheme, so the recording notice opening with
    /// another would change the main window's too.
    pub fn for_app(self) -> Option<tauri::Theme> {
        match self {
            Theme::System => None,
            Theme::Light => Some(tauri::Theme::Light),
            Theme::Dark => Some(tauri::Theme::Dark),
        }
    }
}

/// "Launch at startup": not at all, opening the window, or in the tray.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Startup {
    #[default]
    Off,
    Open,
    Minimized,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VideoSettings {
    /// The tallest clips are recorded at (720 for 720p, say): a larger window is scaled down to
    /// it. `None` records at the window's own size.
    pub max_height: Option<u32>,
    /// How far back a saved clip goes, in seconds. Read through [`VideoSettings::clip_duration`],
    /// which keeps it in range whatever was saved.
    #[serde(deserialize_with = "whole_seconds")]
    pub clip_seconds: u32,
}

impl Default for VideoSettings {
    fn default() -> Self {
        Self {
            max_height: None,
            clip_seconds: MAX_CLIP_SECONDS,
        }
    }
}

/// A number of seconds, rounded to whole ones; anything that isn't a number is the default, so
/// one bad value doesn't lose every other setting.
fn whole_seconds<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<u32, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(value
        .as_f64()
        .filter(|seconds| seconds.is_finite())
        // `as` saturates, so a negative or huge number is 0 or u32::MAX: clamped when read.
        .map_or(MAX_CLIP_SECONDS, |seconds| seconds.round() as u32))
}

impl VideoSettings {
    /// How far back a saved clip goes: `clip_seconds`, kept between [`MIN_CLIP_SECONDS`] and
    /// [`MAX_CLIP_SECONDS`].
    pub fn clip_duration(&self) -> Duration {
        Duration::from_secs(
            self.clip_seconds
                .clamp(MIN_CLIP_SECONDS, MAX_CLIP_SECONDS)
                .into(),
        )
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UploadSettings {
    /// Queues each clip to upload to clipper-service as it's saved. Off (the default), clips stay
    /// on this PC unless one's uploaded by hand. Either way an uploaded clip's file is deleted once
    /// it's sent, since the service keeps the original.
    pub enabled: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AudioSettings {
    /// A track of the recorded window's app.
    pub game: bool,
    /// A track of Discord, whether or not it's running yet.
    pub discord: bool,
    pub microphone: bool,
    /// The input device the microphone track records (an `InputDevice::id`), or `None` for
    /// Windows' default.
    pub microphone_device: Option<String>,
    /// Makes the sources in a clip's Mix about as loud as each other before they're added (see
    /// clipper_capture's `mix`). The separate tracks are never changed.
    pub normalize_volume: bool,
    /// Whether, and how hard, the microphone's background noise is taken out of a clip's Mix (see
    /// clipper_capture's `voice`). The microphone's own track is never changed.
    pub voice_isolation: VoiceIsolation,
    /// With `voice_isolation` fixed, the most the noise is turned down by, in dB.
    pub voice_isolation_db: u8,
}

/// "Voice isolation": off, by how noisy the microphone is, or at a strength picked in settings.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VoiceIsolation {
    Off,
    #[default]
    Auto,
    Fixed,
}

impl AudioSettings {
    /// How hard the recorder takes the microphone's noise out of the Mix; `None` not at all.
    pub fn voice_isolation(&self) -> Option<Strength> {
        match self.voice_isolation {
            VoiceIsolation::Off => None,
            VoiceIsolation::Auto => Some(Strength::Auto),
            VoiceIsolation::Fixed => Some(Strength::Fixed(f32::from(self.voice_isolation_db))),
        }
    }
}

impl Default for AudioSettings {
    fn default() -> Self {
        Self {
            game: true,
            discord: true,
            microphone: false,
            microphone_device: None,
            normalize_volume: false,
            voice_isolation: VoiceIsolation::Auto,
            voice_isolation_db: 6,
        }
    }
}

/// The settings from what redux-persist saved, or the defaults if there's nothing (yet), or it
/// can't be read.
pub fn from_store(saved: Option<serde_json::Value>) -> Settings {
    saved
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default()
}

/// The tracks to record for `source`: the ones switched on, of the game, Discord and the
/// microphone. Tracks for a program that isn't running, or a microphone that isn't connected, are
/// recorded as silence until it is. Nothing's recorded without a source, so no tracks.
///
/// The game's track is the recorded window's process. On the desktop there's no one process,
/// so it's everything the speakers play instead (which has Discord in it too: the mix leaves
/// Discord's own track out, so it isn't heard twice).
pub fn tracks_for(source: Option<&CaptureSource>, settings: &Settings) -> Vec<AudioSource> {
    let Some(source) = source else {
        return Vec::new();
    };
    let audio = &settings.audio;
    let mut tracks = Vec::new();
    if audio.game {
        tracks.push(match source {
            CaptureSource::Window(window) => AudioSource::App {
                pid: window.pid,
                name: "Game".into(),
            },
            CaptureSource::Desktop => AudioSource::Desktop,
        });
    }
    if audio.discord {
        tracks.push(AudioSource::discord());
    }
    if audio.microphone {
        tracks.push(AudioSource::Microphone {
            device: audio.microphone_device.clone(),
        });
    }
    tracks
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn window() -> CaptureSource {
        CaptureSource::Window(clipper_capture::WindowInfo {
            hwnd: 1,
            title: "VALORANT".into(),
            exe: "VALORANT-Win64-Shipping.exe".into(),
            path: String::new(),
            pid: 5,
        })
    }

    fn titles(tracks: &[AudioSource]) -> Vec<&str> {
        tracks.iter().map(AudioSource::title).collect()
    }

    #[test]
    fn records_the_switched_on_tracks_for_a_window() {
        let mut settings = Settings::default();
        settings.audio.microphone = true;
        assert_eq!(
            titles(&tracks_for(Some(&window()), &settings)),
            ["Game", "Discord", "Microphone"]
        );
        settings.audio.game = false;
        settings.audio.discord = false;
        assert_eq!(
            titles(&tracks_for(Some(&window()), &settings)),
            ["Microphone"]
        );
        settings.audio.microphone = false;
        assert!(tracks_for(Some(&window()), &settings).is_empty());
    }

    #[test]
    fn records_everything_the_speakers_play_for_the_desktop() {
        let mut settings = Settings::default();
        settings.audio.microphone = true;
        let tracks = tracks_for(Some(&CaptureSource::Desktop), &settings);
        assert_eq!(titles(&tracks), ["Desktop", "Discord", "Microphone"]);
        assert_eq!(tracks[0], AudioSource::Desktop);
        settings.audio.game = false;
        assert_eq!(
            titles(&tracks_for(Some(&CaptureSource::Desktop), &settings)),
            ["Discord", "Microphone"]
        );
    }

    #[test]
    fn records_nothing_without_a_source() {
        let mut settings = Settings::default();
        settings.audio.microphone = true;
        assert!(tracks_for(None, &settings).is_empty());
    }

    #[test]
    fn keeps_the_clip_duration_in_range() {
        let video = |clip_seconds| VideoSettings {
            clip_seconds,
            ..VideoSettings::default()
        };
        assert_eq!(
            VideoSettings::default().clip_duration(),
            Duration::from_secs(120)
        );
        assert_eq!(video(45).clip_duration(), Duration::from_secs(45));
        assert_eq!(video(0).clip_duration(), Duration::from_secs(10));
        assert_eq!(video(3).clip_duration(), Duration::from_secs(10));
        assert_eq!(video(600).clip_duration(), Duration::from_secs(120));
        // Saved by the UI, or missing from a file saved before there was a choice.
        let saved = from_store(Some(json!({ "video": { "clipSeconds": 90 } })));
        assert_eq!(saved.video.clip_duration(), Duration::from_secs(90));
        let old = from_store(Some(json!({ "video": { "maxHeight": 720 } })));
        assert_eq!(old.video.clip_duration(), Duration::from_secs(120));
        // Whatever else was saved: rounded, clamped, or the default, keeping the other settings.
        let read = |value| {
            from_store(Some(
                json!({ "video": { "maxHeight": 720, "clipSeconds": value } }),
            ))
            .video
        };
        assert_eq!(read(json!(42.4)).clip_duration(), Duration::from_secs(42));
        assert_eq!(read(json!(-5)).clip_duration(), Duration::from_secs(10));
        assert_eq!(read(json!(1e12)).clip_duration(), Duration::from_secs(120));
        assert_eq!(
            read(json!("soon")).clip_duration(),
            Duration::from_secs(120)
        );
        assert_eq!(read(json!(null)).max_height, Some(720));
    }

    #[test]
    fn reads_what_redux_persist_saved() {
        let saved = json!({
            "audio": {
                "game": false,
                "discord": true,
                "microphone": true,
                "microphoneDevice": "{0.0.1.00000000}.{c603}",
                "microphoneDeviceName": "Microphone (Shure MV7)"
            },
            "_persist": { "version": 1, "rehydrated": true }
        });
        let settings = from_store(Some(saved));
        assert!(!settings.audio.game && settings.audio.discord && settings.audio.microphone);
        assert_eq!(
            settings.audio.microphone_device.as_deref(),
            Some("{0.0.1.00000000}.{c603}")
        );
        // Nothing saved, or something unreadable: the defaults.
        assert_eq!(from_store(None), Settings::default());
        assert_eq!(from_store(Some(json!("nonsense"))), Settings::default());
        // A setting added later, missing from an old file, takes its default.
        let old = from_store(Some(json!({ "audio": { "microphone": true } })));
        assert!(old.audio.microphone && old.audio.game && old.audio.discord);
        // The Mix's sources are added as they are until "Normalize volume" is switched on.
        assert!(!old.audio.normalize_volume);
        let normalized = from_store(Some(json!({ "audio": { "normalizeVolume": true } })));
        assert!(normalized.audio.normalize_volume && normalized.audio.game);
        // Voice isolation is automatic unless it's been changed.
        assert_eq!(old.audio.voice_isolation(), Some(Strength::Auto));
        let off = from_store(Some(json!({ "audio": { "voiceIsolation": "off" } })));
        assert_eq!(off.audio.voice_isolation(), None);
        assert!(off.audio.game);
        let fixed = from_store(Some(json!({
            "audio": { "voiceIsolation": "fixed", "voiceIsolationDb": 12 }
        })));
        assert_eq!(fixed.audio.voice_isolation(), Some(Strength::Fixed(12.0)));
        assert!(!old.general.keep_window_loaded);
        assert_eq!(old.video.max_height, None);
        let scaled = from_store(Some(json!({ "video": { "maxHeight": 1080 } })));
        assert_eq!(scaled.video.max_height, Some(1080));
        let native = from_store(Some(json!({ "video": { "maxHeight": null } })));
        assert_eq!(native.video.max_height, None);
        // Uploads are off until they're switched on, whatever the settings they replaced said.
        assert!(!old.uploads.enabled);
        let before = from_store(Some(json!({
            "uploads": { "automatic": true, "deleteAfterUpload": true }
        })));
        assert!(!before.uploads.enabled);
        let enabled = from_store(Some(json!({ "uploads": { "enabled": true } })));
        assert!(enabled.uploads.enabled);
        let kept = from_store(Some(json!({ "general": { "keepWindowLoaded": true } })));
        assert!(kept.general.keep_window_loaded);
        // Clipper doesn't start with Windows until it's asked to.
        assert_eq!(old.general.startup, Startup::Off);
        let startup = from_store(Some(json!({ "general": { "startup": "minimized" } })));
        assert_eq!(startup.general.startup, Startup::Minimized);
        // The theme is Windows' until one's picked.
        assert_eq!(old.general.theme.for_app(), None);
        let dark = from_store(Some(json!({ "general": { "theme": "dark" } })));
        assert_eq!(dark.general.theme.for_app(), Some(tauri::Theme::Dark));
        // The save shortcut is the build's default until another's picked.
        assert_eq!(old.general.save_shortcut, None);
        let shortcut = from_store(Some(json!({ "general": { "saveShortcut": "Alt+KeyS" } })));
        assert_eq!(shortcut.general.save_shortcut.as_deref(), Some("Alt+KeyS"));
        // Updates download by themselves, from stable releases only.
        assert!(old.updates.auto_download && !old.updates.prereleases);
        let updates = from_store(Some(json!({
            "updates": { "autoDownload": false, "prereleases": true }
        })));
        assert!(!updates.updates.auto_download && updates.updates.prereleases);
        // No games yet, the games Clipper knows recorded, and the desktop recorded without one.
        assert!(old.games.list.is_empty() && old.games.detect && old.games.record_desktop);
        let games = from_store(Some(json!({
            "games": {
                "list": [{ "exe": "VALORANT-Win64-Shipping.exe", "name": "VALORANT" }],
                "recordDesktop": false
            }
        })));
        assert_eq!(
            games.games.list,
            [Game {
                exe: "VALORANT-Win64-Shipping.exe".into(),
                name: "VALORANT".into(),
                // Saved before there was a choice: recorded.
                mode: GameMode::Record,
            }]
        );
        assert!(!games.games.record_desktop);
        let ignored = from_store(Some(json!({
            "games": {
                "list": [{ "exe": "cs2.exe", "name": "CS2", "mode": "ignore" }],
                "detect": false
            }
        })));
        assert_eq!(ignored.games.list[0].mode, GameMode::Ignore);
        assert!(!ignored.games.detect);
        assert_eq!(old.library.folder, None);
        let library = from_store(Some(json!({ "library": { "folder": "D:\\Clips" } })));
        assert_eq!(library.library.folder.as_deref(), Some("D:\\Clips"));
        // The recording notice is shown until it's switched off, in the top-right until it's moved.
        assert!(old.notice.enabled);
        assert_eq!(old.notice.corner, Corner::TopRight);
        let notice = from_store(Some(json!({ "notice": { "enabled": false } })));
        assert!(!notice.notice.enabled);
        // Saved before there was a choice of corner.
        assert_eq!(notice.notice.corner, Corner::TopRight);
        for (saved, corner) in [
            ("topLeft", Corner::TopLeft),
            ("topRight", Corner::TopRight),
            ("bottomLeft", Corner::BottomLeft),
            ("bottomRight", Corner::BottomRight),
        ] {
            let moved = from_store(Some(json!({ "notice": { "corner": saved } })));
            assert_eq!(moved.notice.corner, corner);
            assert!(moved.notice.enabled);
        }
    }
}
