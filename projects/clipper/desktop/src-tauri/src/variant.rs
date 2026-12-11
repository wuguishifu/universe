//! Whether this is Clipper or Clipper Dev. `nx dev clipper-desktop` runs with tauri.dev.conf.json,
//! which gives the app its own identifier and link scheme, so a dev build keeps its data, session,
//! library, links and save shortcut apart from an installed Clipper running next to it.

use tauri::Config;
use tauri_plugin_global_shortcut::{Code, Modifiers};

/// What tauri.dev.conf.json names a dev build.
const DEV_IDENTIFIER: &str = "dev.wuguishifu.clipper.dev";

/// The shortcut that saves a clip from anywhere, and how it's written for people.
pub type SaveShortcut = (Modifiers, Code, &'static str);

const SAVE_SHORTCUT: SaveShortcut = (Modifiers::ALT, Code::F9, "Alt+F9");
/// Not Alt+F9, which an installed Clipper running alongside has taken.
const DEV_SAVE_SHORTCUT: SaveShortcut = (
    Modifiers::ALT.union(Modifiers::SHIFT),
    Code::F9,
    "Alt+Shift+F9",
);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Variant {
    Release,
    Dev,
}

impl Variant {
    pub fn of(config: &Config) -> Self {
        if config.identifier == DEV_IDENTIFIER {
            Self::Dev
        } else {
            Self::Release
        }
    }

    pub fn save_shortcut(self) -> SaveShortcut {
        match self {
            Self::Release => SAVE_SHORTCUT,
            Self::Dev => DEV_SAVE_SHORTCUT,
        }
    }

    /// The folder in Videos that the library is in when none's picked in settings.
    pub fn library_folder(self) -> &'static str {
        match self {
            Self::Release => "Clipper",
            Self::Dev => "Clipper Dev",
        }
    }
}

/// Where the refresh token is kept in Credential Manager: one per identifier, so signing in to a
/// dev build doesn't replace an installed Clipper's session.
pub fn credential_target(config: &Config) -> String {
    format!("{}/convex-refresh-token", config.identifier)
}

/// The link scheme Windows opens this build with: the first in the deep-link plugin's config.
pub fn link_scheme(config: &Config) -> String {
    config
        .plugins
        .0
        .get("deep-link")
        .and_then(|deep_link| deep_link.pointer("/desktop/schemes/0"))
        .and_then(|scheme| scheme.as_str())
        .unwrap_or("clipper")
        .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(json: &str) -> Config {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn reads_the_release_and_dev_configs() {
        let release = config(include_str!("../tauri.conf.json"));
        assert_eq!(Variant::of(&release), Variant::Release);
        assert_eq!(link_scheme(&release), "clipper");
        assert_eq!(
            credential_target(&release),
            "dev.wuguishifu.clipper/convex-refresh-token"
        );

        let dev = config(include_str!("../tauri.dev.conf.json"));
        assert_eq!(Variant::of(&dev), Variant::Dev);
        assert_eq!(link_scheme(&dev), "clipper-dev");
        assert_eq!(
            credential_target(&dev),
            "dev.wuguishifu.clipper.dev/convex-refresh-token"
        );
    }

    #[test]
    fn dev_saves_with_another_shortcut() {
        assert_ne!(
            Variant::Dev.save_shortcut().2,
            Variant::Release.save_shortcut().2
        );
    }
}
