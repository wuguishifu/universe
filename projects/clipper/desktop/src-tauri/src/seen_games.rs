//! The games Clipper has detected and recorded (games it knows, not ones the user listed), so
//! Settings → Games can show them to be ignored or renamed. Kept in the app's data folder. It's
//! only a record of what was played, so clearing it changes nothing about what's recorded.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

const FILE: &str = "games-seen.json";
/// Sent with no payload whenever the list changes.
pub const CHANGED_EVENT: &str = "seen-games-changed";

/// Mirrored by `SeenGame` in src/modules/tauri/lib/commands.ts.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeenGame {
    /// Its executable's file name, as the user's list matches it.
    pub exe: String,
    pub name: String,
    /// When it last started being recorded, in milliseconds since the Unix epoch.
    pub last_seen: i64,
}

pub struct SeenGames {
    path: PathBuf,
    list: Mutex<Vec<SeenGame>>,
}

impl SeenGames {
    pub fn open(dir: &Path) -> Self {
        let path = dir.join(FILE);
        let list = match std::fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|e| {
                tracing::warn!(error = %e, "the seen games are unreadable; starting over");
                Vec::new()
            }),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(e) => {
                tracing::warn!(error = %e, "couldn't read the seen games");
                Vec::new()
            }
        };
        Self {
            path,
            list: Mutex::new(list),
        }
    }

    /// Most recently seen first.
    pub fn list(&self) -> Vec<SeenGame> {
        let mut list = self.list.lock().unwrap_or_else(|e| e.into_inner()).clone();
        list.sort_by_key(|g| std::cmp::Reverse(g.last_seen));
        list
    }

    /// Notes that `exe` (called `name`) started being recorded at `now`.
    pub fn record(&self, exe: &str, name: &str, now: i64) {
        let mut list = self.list.lock().unwrap_or_else(|e| e.into_inner());
        match list.iter_mut().find(|g| g.exe.eq_ignore_ascii_case(exe)) {
            Some(game) => {
                game.name = name.to_owned();
                game.last_seen = now;
            }
            None => list.push(SeenGame {
                exe: exe.to_owned(),
                name: name.to_owned(),
                last_seen: now,
            }),
        }
        self.save(&list);
    }

    pub fn clear(&self) {
        let mut list = self.list.lock().unwrap_or_else(|e| e.into_inner());
        list.clear();
        self.save(&list);
    }

    fn save(&self, list: &[SeenGame]) {
        let result = self
            .path
            .parent()
            .map_or(Ok(()), std::fs::create_dir_all)
            .and_then(|()| std::fs::write(&self.path, serde_json::to_vec(list).unwrap()));
        if let Err(e) = result {
            tracing::warn!(error = %e, "couldn't save the seen games");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_each_game_once_newest_first_across_launches() {
        let dir = std::env::temp_dir().join(format!("clipper-seen-games-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let seen = SeenGames::open(&dir);
        assert!(seen.list().is_empty());
        seen.record("cs2.exe", "Counter-Strike 2", 1);
        seen.record("overwatch.exe", "Overwatch", 2);
        seen.record("CS2.exe", "Counter-Strike 2", 3);
        let names = |list: Vec<SeenGame>| list.into_iter().map(|g| g.name).collect::<Vec<_>>();
        assert_eq!(names(seen.list()), ["Counter-Strike 2", "Overwatch"]);

        let reopened = SeenGames::open(&dir);
        assert_eq!(reopened.list(), seen.list());
        reopened.clear();
        assert!(SeenGames::open(&dir).list().is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
