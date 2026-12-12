//! The games Clipper recognizes without being told: clipper-service's list (projects/clipper/games,
//! made from Discord's list of detectable games). A copy is built into Clipper, and a newer one is
//! fetched from `GET /api/games` at launch and daily, and kept in the app's data folder.
//!
//! Each of a game's executables is the lowercase end of its path, like `win64/cs2.exe`: a process
//! is that game when its path ends with one, starting at a folder.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::Duration;

use reqwest::StatusCode;
use reqwest::header::{ETAG, IF_NONE_MATCH};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::clips::service_url;

/// The list this build of Clipper was made with: empty when the build couldn't fetch it (see
/// build.rs).
const BUNDLED: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/games.json"));
/// The newer list, kept between launches, and its ETag.
const CACHE_FILE: &str = "games-list.json";
const ETAG_FILE: &str = "games-list.etag";
/// How often to ask clipper-service for a newer list. It only changes when the service is deployed.
const REFRESH: Duration = Duration::from_secs(24 * 60 * 60);
/// How soon to ask again when asking failed (offline, say).
const RETRY: Duration = Duration::from_secs(60 * 60);

#[derive(Deserialize)]
struct ListFile {
    version: String,
    games: Vec<(String, Vec<String>)>,
}

#[derive(Debug, Default)]
pub struct GameList {
    /// The snapshot's date, e.g. `2026-12-11`; empty for no list.
    version: String,
    names: Vec<String>,
    /// Each executable, by its file name: the whole end of its path, and its game's index in
    /// `names`.
    by_file: HashMap<String, Vec<(String, usize)>>,
}

/// A path as the list writes them: lowercase, with `/` between folders.
fn normalize(path: &str) -> String {
    path.to_lowercase().replace('\\', "/")
}

fn file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or_default()
}

impl GameList {
    pub fn parse(bytes: &[u8]) -> Result<Self, String> {
        let file: ListFile =
            serde_json::from_slice(bytes).map_err(|e| format!("not a games list: {e}"))?;
        let mut list = Self {
            version: file.version,
            names: Vec::with_capacity(file.games.len()),
            by_file: HashMap::new(),
        };
        for (name, exes) in file.games {
            let index = list.names.len();
            list.names.push(name);
            for exe in exes {
                let exe = normalize(&exe);
                if file_name(&exe).is_empty() {
                    continue;
                }
                list.by_file
                    .entry(file_name(&exe).to_owned())
                    .or_default()
                    .push((exe, index));
            }
        }
        Ok(list)
    }

    pub fn version(&self) -> &str {
        &self.version
    }

    pub fn len(&self) -> usize {
        self.names.len()
    }

    /// The name of the game whose executable is at `path`, if it's one. When several of the list's
    /// executables match, the longest (the most specific) wins.
    pub fn find(&self, path: &str) -> Option<&str> {
        let path = normalize(path);
        let candidates = self.by_file.get(file_name(&path))?;
        candidates
            .iter()
            .filter(|(exe, _)| {
                path.ends_with(exe.as_str())
                    && (path.len() == exe.len()
                        || path.as_bytes()[path.len() - exe.len() - 1] == b'/')
            })
            .max_by_key(|(exe, _)| exe.len())
            .map(|(_, index)| self.names[*index].as_str())
    }
}

/// What the UI shows about the list. Mirrored by `GameListInfo` in
/// src/modules/tauri/lib/commands.ts.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameListInfo {
    /// The snapshot's date; empty when Clipper has no list.
    pub version: String,
    pub games: usize,
}

/// The list in use, swapped for a newer one when one's fetched.
pub struct KnownGames {
    current: RwLock<Arc<GameList>>,
    /// The ETag of the list in use, when it came from clipper-service.
    etag: RwLock<Option<String>>,
    dir: PathBuf,
}

impl KnownGames {
    /// The built-in list, or the one kept from clipper-service if it's newer.
    pub fn load(dir: &Path) -> Self {
        let mut current = GameList::parse(BUNDLED).unwrap_or_else(|error| {
            if !BUNDLED.is_empty() {
                tracing::error!(error, "the built-in games list is unreadable");
            }
            GameList::default()
        });
        let mut etag = None;
        match std::fs::read(dir.join(CACHE_FILE)).map(|bytes| GameList::parse(&bytes)) {
            Ok(Ok(cached)) if cached.version >= current.version => {
                current = cached;
                etag = std::fs::read_to_string(dir.join(ETAG_FILE)).ok();
            }
            Ok(Ok(_)) => {}
            Ok(Err(error)) => tracing::warn!(error, "the kept games list is unreadable"),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => tracing::warn!(error = %e, "couldn't read the kept games list"),
        }
        tracing::info!(
            version = current.version(),
            games = current.len(),
            "loaded the games list"
        );
        Self {
            current: RwLock::new(Arc::new(current)),
            etag: RwLock::new(etag),
            dir: dir.to_owned(),
        }
    }

    pub fn current(&self) -> Arc<GameList> {
        self.current
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub fn info(&self) -> GameListInfo {
        let list = self.current();
        GameListInfo {
            version: list.version.clone(),
            games: list.len(),
        }
    }

    /// Takes a list fetched from clipper-service, unless it's older than the one in use, and keeps
    /// it for the next launch. Returns whether it's now the one in use.
    fn take(&self, bytes: &[u8], etag: Option<String>) -> Result<bool, String> {
        let list = GameList::parse(bytes)?;
        if list.version < self.current().version {
            return Ok(false);
        }
        if let Err(e) = std::fs::create_dir_all(&self.dir)
            .and_then(|()| std::fs::write(self.dir.join(CACHE_FILE), bytes))
            .and_then(|()| match &etag {
                Some(etag) => std::fs::write(self.dir.join(ETAG_FILE), etag),
                None => match std::fs::remove_file(self.dir.join(ETAG_FILE)) {
                    Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
                    _ => Ok(()),
                },
            })
        {
            tracing::warn!(error = %e, "couldn't keep the games list");
        }
        tracing::info!(
            version = list.version(),
            games = list.len(),
            "got a newer games list"
        );
        *self.current.write().unwrap_or_else(|e| e.into_inner()) = Arc::new(list);
        *self.etag.write().unwrap_or_else(|e| e.into_inner()) = etag;
        Ok(true)
    }
}

/// Asks clipper-service for a newer list at launch and then daily. `changed` is called when one's
/// taken, so detection uses it right away.
pub fn start(app: AppHandle, changed: impl Fn() + Send + 'static) {
    let Some(base) = service_url() else {
        return;
    };
    let url = format!("{}/api/games", base.trim_end_matches('/'));
    tauri::async_runtime::spawn(async move {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(60))
            .build()
            .expect("an HTTP client");
        loop {
            let wait = match refresh(&app, &http, &url).await {
                Ok(true) => {
                    changed();
                    REFRESH
                }
                Ok(false) => REFRESH,
                Err(error) => {
                    tracing::warn!(error, "couldn't check for a newer games list");
                    RETRY
                }
            };
            tokio::time::sleep(wait).await;
        }
    });
}

async fn refresh(app: &AppHandle, http: &reqwest::Client, url: &str) -> Result<bool, String> {
    let known = app.state::<KnownGames>();
    let etag = known.etag.read().unwrap_or_else(|e| e.into_inner()).clone();
    let mut request = http.get(url);
    if let Some(etag) = etag {
        request = request.header(IF_NONE_MATCH, etag);
    }
    let response = request.send().await.map_err(|e| e.to_string())?;
    match response.status() {
        StatusCode::NOT_MODIFIED => Ok(false),
        StatusCode::OK => {
            let etag = response
                .headers()
                .get(ETAG)
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned);
            let bytes = response.bytes().await.map_err(|e| e.to_string())?;
            known.take(&bytes, etag)
        }
        status => Err(format!("clipper-service answered {status}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list() -> GameList {
        GameList::parse(
            br#"{
                "version": "2026-12-11",
                "games": [
                    ["Counter-Strike 2", ["win64/cs2.exe"]],
                    ["World of Warcraft", ["_retail_/wow.exe", "_ptr_/wow.exe"]],
                    ["Overwatch", ["overwatch.exe"]],
                    ["Generic", ["game.exe"]],
                    ["Specific", ["specific/bin/game.exe"]]
                ]
            }"#,
        )
        .unwrap()
    }

    #[test]
    fn finds_a_game_by_the_end_of_its_path() {
        let list = list();
        assert_eq!(list.len(), 5);
        assert_eq!(list.version(), "2026-12-11");
        assert_eq!(
            list.find(r"D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive\game\bin\win64\cs2.exe"),
            Some("Counter-Strike 2")
        );
        assert_eq!(
            list.find(r"C:\Program Files (x86)\World of Warcraft\_retail_\Wow.exe"),
            Some("World of Warcraft")
        );
        assert_eq!(
            list.find(r"C:\Games\Overwatch\Overwatch.exe"),
            Some("Overwatch")
        );
    }

    #[test]
    fn needs_the_whole_end_of_the_path() {
        let list = list();
        // The right file name in another folder.
        assert_eq!(list.find(r"C:\Games\win32\cs2.exe"), None);
        // A folder that only ends the same way.
        assert_eq!(list.find(r"C:\Games\notwin64\cs2.exe"), None);
        // A file whose name only ends the same way.
        assert_eq!(list.find(r"C:\Games\win64\mycs2.exe"), None);
        assert_eq!(list.find(r"C:\Windows\notepad.exe"), None);
        assert_eq!(list.find(""), None);
    }

    #[test]
    fn prefers_the_most_specific_match() {
        let list = list();
        assert_eq!(list.find(r"C:\Specific\Bin\Game.exe"), Some("Specific"));
        assert_eq!(list.find(r"C:\Other\Game.exe"), Some("Generic"));
    }

    #[test]
    fn matches_a_path_that_is_only_the_executable() {
        assert_eq!(list().find("overwatch.exe"), Some("Overwatch"));
    }

    #[test]
    fn refuses_what_isnt_a_list() {
        assert!(GameList::parse(b"").is_err());
        assert!(GameList::parse(b"[]").is_err());
        assert_eq!(GameList::default().find(r"C:\x\cs2.exe"), None);
    }

    #[test]
    fn keeps_a_newer_list_and_ignores_an_older_one() {
        let dir = std::env::temp_dir().join(format!("clipper-game-list-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let known = KnownGames {
            current: RwLock::new(Arc::new(list())),
            etag: RwLock::new(None),
            dir: dir.clone(),
        };
        let older = br#"{"version":"2026-01-01","games":[]}"#;
        assert_eq!(known.take(older, Some("\"a\"".into())), Ok(false));
        assert_eq!(known.current().len(), 5);

        let newer = br#"{"version":"2027-01-01","games":[["New", ["new.exe"]]]}"#;
        assert_eq!(known.take(newer, Some("\"b\"".into())), Ok(true));
        assert_eq!(known.current().find(r"C:\new.exe"), Some("New"));
        assert_eq!(known.info().version, "2027-01-01");

        // Kept for the next launch, with its ETag.
        let loaded = KnownGames::load(&dir);
        assert_eq!(loaded.current().version(), "2027-01-01");
        assert_eq!(loaded.etag.read().unwrap().as_deref(), Some("\"b\""));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
