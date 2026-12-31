//! Saved clips and how far each one's upload got, in SQLite, so the queue outlives the app, and the
//! cuts made from them on this PC.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::Serialize;

/// Bumped with each change to the tables; `open` brings an older file up to date.
const VERSION: i32 = 2;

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

/// A cut made on this PC from a clip that wasn't uploaded. Mirrored by `LocalCut` in
/// src/modules/tauri/lib/commands.ts.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCut {
    pub id: i64,
    pub path: String,
    pub title: String,
    /// One of clipper-service's categories (`funny`, `clutch`…).
    pub category: String,
    pub game: Option<String>,
    /// When the clip it's from was recorded, like `Clip::saved_at`.
    pub recorded_at: Option<String>,
    /// The clip it's from, which may since have been uploaded. `None` once it's been deleted.
    pub source_clip_id: Option<i64>,
    pub source_path: String,
    /// Where in the clip it's from, in seconds.
    pub start_sec: f64,
    pub end_sec: f64,
    pub duration_sec: f64,
    /// A JPEG of a frame from its middle, if one could be made.
    pub thumbnail: Option<String>,
    /// Local time with no offset, like `saved_at`.
    pub created_at: String,
}

/// SQLite gives a deleted clip's ID to a later one, so the clip a cut's from is the one with that ID
/// and its file.
const CUT_COLUMNS: &str = "id, path, title, category, game, recorded_at, \
                           (SELECT clips.id FROM clips \
                            WHERE clips.id = local_cuts.source_clip_id \
                            AND clips.path = local_cuts.source_path), \
                           source_path, start_sec, end_sec, duration_sec, thumbnail, created_at";

fn local_cut(row: &Row) -> rusqlite::Result<LocalCut> {
    Ok(LocalCut {
        id: row.get(0)?,
        path: row.get(1)?,
        title: row.get(2)?,
        category: row.get(3)?,
        game: row.get(4)?,
        recorded_at: row.get(5)?,
        source_clip_id: row.get(6)?,
        source_path: row.get(7)?,
        start_sec: row.get(8)?,
        end_sec: row.get(9)?,
        duration_sec: row.get(10)?,
        thumbnail: row.get(11)?,
        created_at: row.get(12)?,
    })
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
        if version < 2 {
            db.execute_batch(
                "CREATE TABLE local_cuts (
                    id INTEGER PRIMARY KEY,
                    path TEXT NOT NULL,
                    title TEXT NOT NULL,
                    category TEXT NOT NULL,
                    game TEXT,
                    recorded_at TEXT,
                    source_clip_id INTEGER,
                    source_path TEXT NOT NULL,
                    start_sec REAL NOT NULL,
                    end_sec REAL NOT NULL,
                    duration_sec REAL NOT NULL,
                    thumbnail TEXT,
                    created_at TEXT NOT NULL
                );",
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

    /// Records a cut made on this PC (its `id` is ignored), returning it with its ID.
    pub fn add_cut(&self, cut: &LocalCut) -> rusqlite::Result<LocalCut> {
        self.db.execute(
            "INSERT INTO local_cuts (path, title, category, game, recorded_at, source_clip_id, \
             source_path, start_sec, end_sec, duration_sec, thumbnail, created_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                cut.path,
                cut.title,
                cut.category,
                cut.game,
                cut.recorded_at,
                cut.source_clip_id,
                cut.source_path,
                cut.start_sec,
                cut.end_sec,
                cut.duration_sec,
                cut.thumbnail,
                cut.created_at
            ],
        )?;
        Ok(LocalCut {
            id: self.db.last_insert_rowid(),
            ..cut.clone()
        })
    }

    /// The cuts made on this PC, newest first.
    pub fn cuts(&self) -> rusqlite::Result<Vec<LocalCut>> {
        let mut query = self.db.prepare(&format!(
            "SELECT {CUT_COLUMNS} FROM local_cuts ORDER BY id DESC"
        ))?;
        query.query_map([], local_cut)?.collect()
    }

    pub fn cut(&self, id: i64) -> rusqlite::Result<Option<LocalCut>> {
        self.db
            .query_row(
                &format!("SELECT {CUT_COLUMNS} FROM local_cuts WHERE id = ?1"),
                [id],
                local_cut,
            )
            .optional()
    }

    pub fn set_cut_thumbnail(&self, id: i64, thumbnail: &str) -> rusqlite::Result<()> {
        self.db.execute(
            "UPDATE local_cuts SET thumbnail = ?2 WHERE id = ?1",
            params![id, thumbnail],
        )?;
        Ok(())
    }

    pub fn remove_cut(&self, id: i64) -> rusqlite::Result<()> {
        self.db
            .execute("DELETE FROM local_cuts WHERE id = ?1", [id])?;
        Ok(())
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

    fn cut_from(source_clip_id: i64, source_path: &str) -> LocalCut {
        LocalCut {
            id: 0,
            path: "cuts/Ace.mp4".into(),
            title: "Ace".into(),
            category: "clutch".into(),
            game: Some("Valorant".into()),
            recorded_at: Some("2026-12-05T20:00:00".into()),
            source_clip_id: Some(source_clip_id),
            source_path: source_path.into(),
            start_sec: 10.5,
            end_sec: 20.25,
            duration_sec: 9.75,
            thumbnail: None,
            created_at: "2026-12-09T12:00:00".into(),
        }
    }

    #[test]
    fn a_cut_isnt_from_a_later_clip_given_its_deleted_ones_id() {
        let store = Store::in_memory().unwrap();
        let deleted = store
            .add("a.mp4", "2026-12-05T20:00:00", None, false)
            .unwrap();
        let cut = store.add_cut(&cut_from(deleted, "a.mp4")).unwrap().id;
        let source = || store.cut(cut).unwrap().unwrap().source_clip_id;
        assert_eq!(source(), Some(deleted));

        assert!(store.remove_unsent(deleted).unwrap());
        assert_eq!(source(), None);
        let later = store
            .add("b.mp4", "2026-12-06T20:00:00", None, false)
            .unwrap();
        assert_eq!(later, deleted, "SQLite reused the ID");
        assert_eq!(source(), None);
        assert_eq!(store.cuts().unwrap()[0].source_clip_id, None);
    }

    #[test]
    fn keeps_the_cuts_made_on_this_pc() {
        let store = Store::in_memory().unwrap();
        let source = store
            .add("originals/a.mp4", "2026-12-05T20:00:00", None, false)
            .unwrap();
        let cut = cut_from(source, "originals/a.mp4");
        let first = store.add_cut(&cut).unwrap();
        let second = store.add_cut(&cut).unwrap();
        assert_ne!(first.id, second.id);
        store.set_cut_thumbnail(first.id, "t.jpg").unwrap();
        assert_eq!(
            store
                .cuts()
                .unwrap()
                .iter()
                .map(|c| c.id)
                .collect::<Vec<_>>(),
            [second.id, first.id]
        );
        let read = store.cut(first.id).unwrap().unwrap();
        assert_eq!(read.thumbnail.as_deref(), Some("t.jpg"));
        assert_eq!(
            LocalCut {
                thumbnail: None,
                ..read
            },
            first
        );
        store.remove_cut(first.id).unwrap();
        assert!(store.cut(first.id).unwrap().is_none());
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
