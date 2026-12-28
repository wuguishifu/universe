//! Where clips go on this PC: a library folder (Settings → General; `Videos\Clipper` unless
//! another's picked) with the recordings saved by the save shortcut in `originals`, and the cuts made from
//! them in `cuts`. Changing the folder only changes where new files go: nothing's moved.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::settings::Settings;

/// The library's folders now. Mirrored by `LibraryFolders` in src/modules/tauri/lib/commands.ts.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryFolders {
    /// `Videos\Clipper`, used when no other folder's picked.
    pub default_root: String,
    pub root: String,
    pub originals: String,
    pub cuts: String,
}

/// The folder picked in settings, or `default_root`. A folder that isn't a full path (an empty
/// or hand-edited setting) is ignored, so files never land relative to wherever Clipper started.
pub fn root(default_root: &Path, settings: &Settings) -> PathBuf {
    settings
        .library
        .folder
        .as_deref()
        .map(str::trim)
        .map(PathBuf::from)
        .filter(|folder| folder.is_absolute())
        .unwrap_or_else(|| default_root.to_owned())
}

pub fn originals(root: &Path) -> PathBuf {
    root.join("originals")
}

pub fn cuts(root: &Path) -> PathBuf {
    root.join("cuts")
}

pub fn folders(default_root: &Path, settings: &Settings) -> LibraryFolders {
    let root = root(default_root, settings);
    LibraryFolders {
        default_root: default_root.display().to_string(),
        originals: originals(&root).display().to_string(),
        cuts: cuts(&root).display().to_string(),
        root: root.display().to_string(),
    }
}

/// `title` made fit for a file name: without the characters Windows doesn't allow, at most 60
/// characters, or `fallback` if that leaves nothing.
pub fn file_stem(title: &str, fallback: &str) -> String {
    let name: String = title
        .chars()
        .filter(|c| !"<>:\"/\\|?*".contains(*c) && !c.is_control())
        .take(60)
        .collect();
    // Windows drops trailing dots and spaces from a name.
    match name.trim().trim_end_matches('.') {
        "" => fallback.into(),
        name => name.into(),
    }
}

/// `<stem>.mp4` in `dir`, or `<stem> (2).mp4`, `<stem> (3).mp4`… if it's taken, so a file saved
/// in the same second as the last one doesn't overwrite it.
pub fn unused_path(dir: &Path, stem: &str) -> PathBuf {
    let mut path = dir.join(format!("{stem}.mp4"));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{stem} ({n}).mp4"));
        n += 1;
    }
    path
}

/// Opens `dir` in Explorer, making it first if it isn't there yet (nothing's been saved).
pub fn open_in_explorer(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir)
        .and_then(|()| std::process::Command::new("explorer").arg(dir).spawn())
        .map(drop)
        .map_err(|error| format!("Couldn't open {}: {error}", dir.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with_folder(folder: Option<&str>) -> Settings {
        let mut settings = Settings::default();
        settings.library.folder = folder.map(str::to_owned);
        settings
    }

    #[test]
    fn names_files_windows_allows() {
        assert_eq!(file_stem("VALORANT", "Clipper"), "VALORANT");
        assert_eq!(file_stem("a: b/c?", "Clipper"), "a bc");
        assert_eq!(file_stem("  ...", "Clipper"), "Clipper");
        assert_eq!(file_stem("Wait...", "Clip"), "Wait");
        assert_eq!(file_stem(&"x".repeat(100), "Clip").len(), 60);
    }

    #[test]
    fn never_reuses_a_file_name() {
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
    fn uses_the_picked_folder_or_the_default() {
        let default = Path::new(r"C:\Users\alice\Videos\Clipper");
        assert_eq!(root(default, &with_folder(None)), default);
        assert_eq!(
            root(default, &with_folder(Some(r"D:\Clips"))),
            Path::new(r"D:\Clips")
        );
        // Not a full path: the default, rather than somewhere relative to the working directory.
        assert_eq!(root(default, &with_folder(Some(""))), default);
        assert_eq!(root(default, &with_folder(Some("Clips"))), default);

        let folders = folders(default, &with_folder(Some(r"D:\Clips")));
        assert_eq!(folders.originals, r"D:\Clips\originals");
        assert_eq!(folders.cuts, r"D:\Clips\cuts");
        assert_eq!(folders.default_root, r"C:\Users\alice\Videos\Clipper");
    }
}
