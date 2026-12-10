//! Saved clips and how far each one's upload got, in SQLite, so the queue outlives the app.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::Serialize;

/// Bumped with each change to the tables; `open` brings an older file up to date.
const VERSION: i32 = 1;

/// Mirrors `ClipState` in src/modules/tauri/lib/commands.ts.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ClipState {
    /// Saved, and not to be uploaded unless asked (uploads were off).
    Saved,
    /// Waiting its turn, or for the service or a sign-in (`error` says which).
    Queued,
    Uploading,
    /// Uploaded and sent to be processed.
    Sent,
    /// Won't upload as it is; `error` says why. Asking again queues it again.
    Failed,
}

impl ClipState {
    fn as_str(self) -> &'static str {
        match self {
            Self::Saved => "saved",
            Self::Queued => "queued",
            Self::Uploading => "uploading",
            Self::Sent => "sent",
            Self::Failed => "failed",
        }
    }

    fn parse(text: &str) -> Self {
        match text {
            "queued" => Self::Queued,
            "uploading" => Self::Uploading,
            "sent" => Self::Sent,
            "failed" => Self::Failed,
            _ => Self::Saved,
        }
    }
}

/// One saved clip. Mirrored by `Clip` in src/modules/tauri/lib/commands.ts.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub id: i64,
    pub path: String,
    /// Local time with no offset, like `2026-12-05T21:04:11`.
    pub saved_at: String,
    pub game: Option<String>,
    pub state: ClipState,
    pub error: Option<String>,
    /// Filled in when the upload starts.
    pub size_bytes: Option<u64>,
    pub duration_sec: Option<f64>,
    #[serde(skip)]
    pub checksum_crc64nvme: Option<String>,
    pub uploaded_bytes: u64,
    /// Its ID in clipper-service, once it's been created there.
    pub clip_id: Option<String>,
}

/// Sizes are i64 in SQLite, which a clip (5 GiB at most) is far inside.
pub struct Store {
    db: Connection,
}

const COLUMNS: &str = "id, path, saved_at, game, state, error, size_bytes, duration_sec, \
                       checksum_crc64nvme, uploaded_bytes, clip_id";

fn clip(row: &Row) -> rusqlite::Result<Clip> {
    Ok(Clip {
        id: row.get(0)?,
        path: row.get(1)?,
        saved_at: row.get(2)?,
        game: row.get(3)?,
        state: ClipState::parse(&row.get::<_, String>(4)?),
        error: row.get(5)?,
        size_bytes: row.get::<_, Option<i64>>(6)?.map(|size| size as u64),
        duration_sec: row.get(7)?,
        checksum_crc64nvme: row.get(8)?,
        uploaded_bytes: row.get::<_, i64>(9)? as u64,
        clip_id: row.get(10)?,
    })
}

impl Store {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        Self::with(Connection::open(path)?)
    }

    #[cfg(test)]
    fn in_memory() -> rusqlite::Result<Self> {
        Self::with(Connection::open_in_memory()?)
    }

    fn with(db: Connection) -> rusqlite::Result<Self> {
        let version: i32 = db.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if version < 1 {
            db.execute_batch(
                "CREATE TABLE clips (
                    id INTEGER PRIMARY KEY,
                    path TEXT NOT NULL,
                    saved_at TEXT NOT NULL,
                    game TEXT,
                    state TEXT NOT NULL,
                    error TEXT,
                    size_bytes INTEGER,
                    duration_sec REAL,
                    checksum_crc64nvme TEXT,
                    uploaded_bytes INTEGER NOT NULL DEFAULT 0,
                    clip_id TEXT
                );
                CREATE INDEX clips_by_state ON clips (state, id);",
            )?;
        }
        db.pragma_update(None, "user_version", VERSION)?;
        Ok(Self { db })
    }

    pub fn add(
        &self,
        path: &str,
        saved_at: &str,
        game: Option<&str>,
        queued: bool,
    ) -> rusqlite::Result<i64> {
        let state = if queued {
            ClipState::Queued
        } else {
            ClipState::Saved
        };
        self.db.execute(
            "INSERT INTO clips (path, saved_at, game, state) VALUES (?1, ?2, ?3, ?4)",
            params![path, saved_at, game, state.as_str()],
        )?;
        Ok(self.db.last_insert_rowid())
    }

    /// The most recent clips first.
    pub fn recent(&self, limit: u32) -> rusqlite::Result<Vec<Clip>> {
        let mut query = self.db.prepare(&format!(
            "SELECT {COLUMNS} FROM clips ORDER BY id DESC LIMIT ?1"
        ))?;
        query.query_map([limit], clip)?.collect()
    }

    /// The oldest clip waiting to upload, or one whose upload was cut off (the app closed).
    pub fn next_to_upload(&self) -> rusqlite::Result<Option<Clip>> {
        self.db
            .query_row(
                &format!(
                    "SELECT {COLUMNS} FROM clips WHERE state IN ('queued', 'uploading') \
                     ORDER BY state = 'uploading' DESC, id LIMIT 1"
                ),
                [],
                clip,
            )
            .optional()
    }

    /// Queues a clip that's saved, or failed, again. Whether it did.
    pub fn queue(&self, id: i64) -> rusqlite::Result<bool> {
        let changed = self.db.execute(
            "UPDATE clips SET state = 'queued', error = NULL \
             WHERE id = ?1 AND state IN ('saved', 'failed')",
            [id],
        )?;
        Ok(changed > 0)
    }

    pub fn set_state(
        &self,
        id: i64,
        state: ClipState,
        error: Option<&str>,
    ) -> rusqlite::Result<()> {
        self.db.execute(
            "UPDATE clips SET state = ?2, error = ?3 WHERE id = ?1",
            params![id, state.as_str(), error],
        )?;
        Ok(())
    }

    pub fn set_file(
        &self,
        id: i64,
        checksum: &str,
        size_bytes: u64,
        duration_sec: f64,
    ) -> rusqlite::Result<()> {
        self.db.execute(
            "UPDATE clips SET checksum_crc64nvme = ?2, size_bytes = ?3, duration_sec = ?4 WHERE id = ?1",
            params![id, checksum, size_bytes as i64, duration_sec],
        )?;
        Ok(())
    }

    /// The clips that haven't been sent, newest first: the ones whose files should still be on
    /// this PC (unless they were deleted or moved outside Clipper).
    pub fn unsent(&self) -> rusqlite::Result<Vec<Clip>> {
        let mut query = self.db.prepare(&format!(
            "SELECT {COLUMNS} FROM clips WHERE state != 'sent' ORDER BY id DESC"
        ))?;
        query.query_map([], clip)?.collect()
    }

    pub fn get(&self, id: i64) -> rusqlite::Result<Option<Clip>> {
        self.db
            .query_row(
                &format!("SELECT {COLUMNS} FROM clips WHERE id = ?1"),
                [id],
                clip,
            )
            .optional()
    }

    pub fn set_duration(&self, id: i64, duration_sec: f64) -> rusqlite::Result<()> {
        self.db.execute(
            "UPDATE clips SET duration_sec = ?2 WHERE id = ?1",
            params![id, duration_sec],
        )?;
        Ok(())
    }

    /// Forgets a clip that isn't uploading or sent (its file's already deleted). Whether it did.
    pub fn remove_unsent(&self, id: i64) -> rusqlite::Result<bool> {
        let changed = self.db.execute(
            "DELETE FROM clips WHERE id = ?1 AND state IN ('saved', 'failed')",
            [id],
        )?;
        Ok(changed > 0)
    }

    pub fn set_clip_id(&self, id: i64, clip_id: &str) -> rusqlite::Result<()> {
        self.db.execute(
            "UPDATE clips SET clip_id = ?2 WHERE id = ?1",
            params![id, clip_id],
        )?;
        Ok(())
    }

    pub fn set_uploaded_bytes(&self, id: i64, bytes: u64) -> rusqlite::Result<()> {
        self.db.execute(
            "UPDATE clips SET uploaded_bytes = ?2 WHERE id = ?1",
            params![id, bytes as i64],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queues_clips_oldest_first_resuming_a_cut_off_upload_before_them() {
        let store = Store::in_memory().unwrap();
        let first = store
            .add("a.mp4", "2026-12-05T20:00:00", None, true)
            .unwrap();
        let saved = store
            .add("b.mp4", "2026-12-05T20:01:00", Some("Valorant"), false)
            .unwrap();
        let second = store
            .add("c.mp4", "2026-12-05T20:02:00", None, true)
            .unwrap();
        assert_eq!(store.next_to_upload().unwrap().unwrap().id, first);

        store.set_state(second, ClipState::Uploading, None).unwrap();
        assert_eq!(store.next_to_upload().unwrap().unwrap().id, second);

        store.set_state(first, ClipState::Sent, None).unwrap();
        store
            .set_state(second, ClipState::Failed, Some("nope"))
            .unwrap();
        assert!(store.next_to_upload().unwrap().is_none());

        assert!(store.queue(saved).unwrap());
        assert!(
            !store.queue(first).unwrap(),
            "a sent clip isn't queued again"
        );
        let recent = store.recent(10).unwrap();
        assert_eq!(
            recent.iter().map(|clip| clip.id).collect::<Vec<_>>(),
            [second, saved, first]
        );
        assert_eq!(recent[1].state, ClipState::Queued);
        assert_eq!(recent[1].game.as_deref(), Some("Valorant"));
        assert_eq!(recent[0].error.as_deref(), Some("nope"));
    }

    #[test]
    fn keeps_what_it_learns_about_the_file() {
        let store = Store::in_memory().unwrap();
        let id = store
            .add("a.mp4", "2026-12-05T20:00:00", None, true)
            .unwrap();
        store.set_file(id, "L2HCKdvbAQA=", 13, 12.5).unwrap();
        store.set_clip_id(id, "k17abc").unwrap();
        store.set_uploaded_bytes(id, 13).unwrap();
        let clip = store.next_to_upload().unwrap().unwrap();
        assert_eq!(clip.checksum_crc64nvme.as_deref(), Some("L2HCKdvbAQA="));
        assert_eq!(
            (clip.size_bytes, clip.duration_sec, clip.uploaded_bytes),
            (Some(13), Some(12.5), 13)
        );
        assert_eq!(clip.clip_id.as_deref(), Some("k17abc"));
    }

    #[test]
    fn lists_and_forgets_the_clips_on_this_pc() {
        let store = Store::in_memory().unwrap();
        let sent = store
            .add("a.mp4", "2026-12-05T20:00:00", None, true)
            .unwrap();
        let saved = store
            .add("b.mp4", "2026-12-05T20:01:00", None, false)
            .unwrap();
        let queued = store
            .add("c.mp4", "2026-12-05T20:02:00", None, true)
            .unwrap();
        store.set_state(sent, ClipState::Sent, None).unwrap();
        store.set_duration(saved, 30.5).unwrap();
        let unsent = store.unsent().unwrap();
        assert_eq!(
            unsent.iter().map(|clip| clip.id).collect::<Vec<_>>(),
            [queued, saved]
        );
        assert_eq!(unsent[1].duration_sec, Some(30.5));
        assert_eq!(store.get(saved).unwrap().unwrap().path, "b.mp4");
        assert!(store.get(999).unwrap().is_none());

        assert!(!store.remove_unsent(queued).unwrap(), "it's uploading");
        assert!(!store.remove_unsent(sent).unwrap());
        assert!(store.remove_unsent(saved).unwrap());
        assert!(store.get(saved).unwrap().is_none());
    }

    #[test]
    fn opens_a_file_it_made_before() {
        let path =
            std::env::temp_dir().join(format!("clipper-store-{}.sqlite3", std::process::id()));
        let _ = std::fs::remove_file(&path);
        Store::open(&path)
            .unwrap()
            .add("a.mp4", "2026-12-05T20:00:00", None, true)
            .unwrap();
        let again = Store::open(&path).unwrap().recent(10).unwrap();
        let _ = std::fs::remove_file(&path);
        assert_eq!(again.len(), 1);
    }
}
