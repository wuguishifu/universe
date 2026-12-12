//! Cuts made on this PC from clips that haven't been uploaded: cut in Rust without decoding
//! (clipper_capture::cut), saved in the library's `cuts` folder, and listed from the `local_cuts`
//! table.

use std::path::{Path, PathBuf};

use serde::Deserialize;
use tauri::{AppHandle, Manager};

use super::store::LocalCut;
use super::{Clips, LOCAL_THUMBNAIL_MAX_WIDTH};
use crate::library;

/// clipper-service's categories, which a cut on this PC takes one of too, so it keeps it if it's
/// uploaded.
const CATEGORIES: [&str; 6] = ["funny", "clutch", "skill", "fail", "chaos", "other"];
/// As long as clipper-service lets a cut's title be.
const MAX_TITLE_CHARS: usize = 200;

/// The cut to make, from the editor. Mirrored by `LocalEdit` in src/modules/tauri/lib/commands.ts.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalEdit {
    pub start_sec: f64,
    pub end_sec: f64,
    pub title: String,
    pub category: String,
}

impl Clips {
    /// Cuts `edit` out of the clip `id` into `cuts_dir`, keeping the clip. Blocks while it's cut
    /// (well under a second for a cut of a minute or two) and its thumbnail made.
    pub fn cut_local(
        &self,
        app: &AppHandle,
        id: i64,
        edit: LocalEdit,
        cuts_dir: &Path,
    ) -> Result<LocalCut, String> {
        let title = edit.title.trim();
        if title.is_empty() || title.chars().count() > MAX_TITLE_CHARS {
            return Err(format!(
                "A cut's title is 1 to {MAX_TITLE_CHARS} characters"
            ));
        }
        if !CATEGORIES.contains(&edit.category.as_str()) {
            return Err(format!("{} isn't a category", edit.category));
        }
        let clip = self
            .with(|store| store.get(id))?
            .ok_or("That recording isn't on this PC anymore")?;
        std::fs::create_dir_all(cuts_dir)
            .map_err(|error| format!("Couldn't make {}: {error}", cuts_dir.display()))?;
        let now = chrono::Local::now();
        let path = library::unused_path(
            cuts_dir,
            &format!(
                "{} {}",
                library::file_stem(title, "Clip"),
                now.format("%Y-%m-%d %H-%M-%S")
            ),
        );
        let made =
            clipper_capture::cut::cut(Path::new(&clip.path), &path, edit.start_sec, edit.end_sec)?;
        tracing::info!(id, path = %path.display(), ?made, "cut a clip on this PC");

        let cut = self.with(|store| {
            store.add_cut(&LocalCut {
                id: 0,
                path: path.display().to_string(),
                title: title.to_owned(),
                category: edit.category,
                game: clip.game.clone(),
                recorded_at: Some(clip.saved_at.clone()),
                source_clip_id: Some(id),
                source_path: clip.path.clone(),
                start_sec: made.start_sec,
                end_sec: made.start_sec + made.duration_sec,
                duration_sec: made.duration_sec,
                thumbnail: None,
                created_at: now.format("%Y-%m-%dT%H:%M:%S").to_string(),
            })
        });
        // Not listed means the user couldn't find or delete it, so it isn't kept.
        let cut = cut.inspect_err(|_| {
            let _ = std::fs::remove_file(&path);
        })?;
        let cut = match self.cut_thumbnail(&cut) {
            Some(thumbnail) => {
                let thumbnail = thumbnail.display().to_string();
                self.update(|store| store.set_cut_thumbnail(cut.id, &thumbnail));
                LocalCut {
                    thumbnail: Some(thumbnail),
                    ..cut
                }
            }
            None => cut,
        };
        self.allow_cut(app, &cut);
        self.changed(app);
        Ok(cut)
    }

    /// A frame from the middle of the cut, or `None` (logged) if it couldn't be made: the cut's
    /// listed without one.
    fn cut_thumbnail(&self, cut: &LocalCut) -> Option<PathBuf> {
        let out = self.thumbnails.join(format!("cut-{}.jpg", cut.id));
        let made = clipper_capture::video::thumbnail::jpeg(
            Path::new(&cut.path),
            cut.duration_sec / 2.0,
            LOCAL_THUMBNAIL_MAX_WIDTH,
        )
        .and_then(|jpeg| {
            std::fs::create_dir_all(&self.thumbnails)
                .and_then(|()| std::fs::write(&out, jpeg))
                .map_err(|error| error.to_string())
        });
        match made {
            Ok(()) => Some(out),
            Err(error) => {
                tracing::warn!(id = cut.id, %error, "couldn't make the cut's thumbnail");
                // It may be half written (a full disk, say), and the cut won't name it, so nothing
                // would remove it later.
                let _ = std::fs::remove_file(&out);
                None
            }
        }
    }

    /// The cuts made on this PC whose files are still there, newest first, each let through the
    /// asset protocol.
    pub fn local_cuts(&self, app: &AppHandle) -> Result<Vec<LocalCut>, String> {
        let cuts: Vec<LocalCut> = self
            .with(|store| store.cuts())?
            .into_iter()
            // Deleted or moved outside Clipper.
            .filter(|cut| Path::new(&cut.path).is_file())
            .collect();
        for cut in &cuts {
            self.allow_cut(app, cut);
        }
        Ok(cuts)
    }

    fn allow_cut(&self, app: &AppHandle, cut: &LocalCut) {
        let scope = app.asset_protocol_scope();
        if let Err(error) = scope.allow_file(&cut.path) {
            tracing::warn!(%error, path = cut.path, "couldn't let the UI play a cut");
        }
        if let Some(thumbnail) = &cut.thumbnail {
            let _ = scope.allow_file(thumbnail);
        }
    }

    /// Deletes a cut made on this PC: its file, its thumbnail, and its row.
    pub fn delete_local_cut(&self, app: &AppHandle, id: i64) -> Result<(), String> {
        let Some(cut) = self.with(|store| store.cut(id))? else {
            return Ok(());
        };
        match std::fs::remove_file(&cut.path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("Couldn't delete {}: {error}", cut.path)),
        }
        if let Some(thumbnail) = &cut.thumbnail {
            let _ = std::fs::remove_file(thumbnail);
        }
        self.with(|store| store.remove_cut(id))?;
        tracing::info!(id, path = cut.path, "deleted a cut from this PC");
        self.changed(app);
        Ok(())
    }

    /// Where a cut made on this PC is, to save a copy of.
    pub fn local_cut_path(&self, id: i64) -> Result<PathBuf, String> {
        self.with(|store| store.cut(id))?
            .map(|cut| PathBuf::from(cut.path))
            .ok_or_else(|| "That cut isn't on this PC anymore".into())
    }

    /// Opens Explorer on the cut's folder, with it selected.
    pub fn reveal_local_cut(&self, id: i64) -> Result<(), String> {
        let cut = self
            .with(|store| store.cut(id))?
            .ok_or("That cut isn't on this PC anymore")?;
        tauri_plugin_opener::reveal_item_in_dir(&cut.path)
            .map_err(|error| format!("Couldn't show {}: {error}", cut.path))
    }
}
