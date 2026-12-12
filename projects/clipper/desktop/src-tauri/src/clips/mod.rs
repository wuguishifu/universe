//! The clips saved on this PC and their uploads to clipper-service. A worker uploads one at a time,
//! oldest first, and waits while a window's being recorded, while signed out or while the service
//! can't be reached. The queue is in SQLite (`store`), so uploads carry on after a restart, from
//! the parts the service has.

mod cuts;
mod store;

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use clipper_contracts::ProcessedClip;
use clipper_uploader::service::Service;
use clipper_uploader::upload::{self, ClipMedia, MadeProxy, TokenSource, UploadError};
use clipper_uploader::{checksum, mp4};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{Notify, watch};

use crate::account::Account;
use crate::results::ResultsState;
pub use cuts::LocalEdit;
use store::Store;
pub use store::{Clip, ClipState, LocalCut};

/// Sent with no payload whenever a clip is added or its upload moves on.
pub const CHANGED_EVENT: &str = "clips-changed";
/// The clips the UI lists.
const RECENT: u32 = 50;
/// The widest a clip's thumbnail is, as wide as clipper-service makes its cuts' thumbnails.
const THUMBNAIL_MAX_WIDTH: u32 = 1280;
/// The widest the frame a clip on this PC is listed by is: a card in a grid.
const LOCAL_THUMBNAIL_MAX_WIDTH: u32 = 640;

/// Where to upload: `CLIPPER_SERVICE_URL` when Clipper runs, else when it was built, else (in a
/// debug build) a service running locally.
pub fn service_url() -> Option<String> {
    std::env::var("CLIPPER_SERVICE_URL")
        .ok()
        .or_else(|| option_env!("CLIPPER_SERVICE_URL").map(str::to_owned))
        .or_else(|| cfg!(debug_assertions).then(|| "http://localhost:3008".to_owned()))
        .filter(|url| !url.is_empty())
}

/// What the UI lists. Mirrored by `ClipList` in src/modules/tauri/lib/commands.ts.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipList {
    /// False when the build doesn't know where to upload.
    pub uploads_configured: bool,
    /// True while a game from the list is being recorded: queued clips wait until it isn't.
    pub waiting_for_game: bool,
    pub clips: Vec<Clip>,
}

/// A clip whose file is on this PC, not uploaded: what the originals list shows for it. Mirrored by
/// `LocalClip` in src/modules/tauri/lib/commands.ts.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalClip {
    pub id: i64,
    pub path: String,
    pub saved_at: String,
    pub game: Option<String>,
    pub duration_sec: Option<f64>,
    pub size_bytes: u64,
    /// A JPEG of a frame from its middle, once one's been made.
    pub thumbnail: Option<String>,
    /// Any state but `Sent`: `Saved` (not asked to upload), `Queued` or `Uploading` while it's on
    /// its way up (after which it's deleted), or `Failed`, with `error` saying why.
    pub state: ClipState,
    pub error: Option<String>,
}

pub struct Clips {
    store: Mutex<Store>,
    /// Where the frames clips on this PC are listed by are kept, by clip.
    thumbnails: PathBuf,
    /// Where clips' Gemini proxies are kept while they upload, by clip and spec, so an upload
    /// that stops and starts again doesn't make its proxy again.
    proxies: PathBuf,
    /// The files whose thumbnails are being made (or failed), so each is made once. By file
    /// rather than id: a later clip can be given a deleted one's id.
    making_thumbnails: Mutex<HashSet<PathBuf>>,
    service: Option<Service>,
    /// Woken when there may be something new to upload: a clip queued, or a sign-in.
    wake: Notify,
    /// Whether a game from the list is being recorded. Uploads wait until it isn't, so they
    /// don't take its bandwidth while it's played.
    playing: watch::Sender<bool>,
}

impl Clips {
    pub fn open(db: &Path) -> Result<Self, String> {
        // On a fresh install nothing has made the app's data folder yet, and SQLite won't.
        if let Some(dir) = db.parent() {
            std::fs::create_dir_all(dir)
                .map_err(|error| format!("Couldn't create {}: {error}", dir.display()))?;
        }
        let store =
            Store::open(db).map_err(|error| format!("Couldn't open {}: {error}", db.display()))?;
        let url = service_url();
        tracing::info!(service = ?url, db = %db.display(), "clips");
        Ok(Self {
            store: Mutex::new(store),
            thumbnails: db.with_file_name("thumbnails"),
            proxies: db.with_file_name("proxies"),
            making_thumbnails: Mutex::default(),
            service: url.as_deref().map(Service::new),
            wake: Notify::new(),
            playing: watch::Sender::new(false),
        })
    }

    pub fn list(&self) -> Result<ClipList, String> {
        Ok(ClipList {
            uploads_configured: self.service.is_some(),
            waiting_for_game: *self.playing.borrow(),
            clips: self.with(|store| store.recent(RECENT))?,
        })
    }

    /// A clip that's just been saved, queued to upload if `upload` is on.
    pub fn add(&self, app: &AppHandle, path: &Path, game: Option<&str>, upload: bool) {
        let saved_at = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string();
        let path = path.display().to_string();
        match self.with(|store| store.add(&path, &saved_at, game, upload)) {
            Ok(_) => {
                self.changed(app);
                self.wake.notify_one();
            }
            Err(error) => tracing::error!(%error, "couldn't add the clip to the queue"),
        }
    }

    /// The clips whose files are on this PC and haven't been sent, newest first. Each file (and
    /// its thumbnail) is let through the asset protocol, so the UI can play it. A thumbnail that
    /// isn't made yet is made in the background, and the list changes once it is.
    pub fn local(&self, app: &AppHandle) -> Result<Vec<LocalClip>, String> {
        let clips = self.with(|store| store.unsent())?;
        let scope = app.asset_protocol_scope();
        let mut local = Vec::new();
        for clip in clips {
            let path = PathBuf::from(&clip.path);
            // Deleted or moved outside Clipper: it isn't on this PC anymore.
            let Ok(metadata) = std::fs::metadata(&path) else {
                continue;
            };
            let duration_sec = clip.duration_sec.or_else(|| {
                let duration = mp4::duration_sec(&path)?;
                self.update(|store| store.set_duration(clip.id, duration));
                Some(duration)
            });
            let thumbnail = self.thumbnail_path(clip.id, &path);
            let thumbnail = if thumbnail.is_file() {
                let _ = scope.allow_file(&thumbnail);
                Some(thumbnail.display().to_string())
            } else {
                if let Some(duration) = duration_sec {
                    self.make_thumbnail(app, clip.id, &path, duration);
                }
                None
            };
            if let Err(error) = scope.allow_file(&path) {
                tracing::warn!(%error, path = %path.display(), "couldn't let the UI play a clip");
            }
            local.push(LocalClip {
                id: clip.id,
                path: clip.path,
                saved_at: clip.saved_at,
                game: clip.game,
                duration_sec,
                size_bytes: metadata.len(),
                thumbnail,
                state: clip.state,
                error: clip.error,
            });
        }
        Ok(local)
    }

    /// Where a clip's thumbnail goes: named by its file as well as its id, since SQLite gives a
    /// deleted clip's id to the next one, and a thumbnail still being made for the old clip must
    /// never be taken (or removed) as the new one's.
    fn thumbnail_path(&self, id: i64, path: &Path) -> PathBuf {
        self.thumbnails.join(format!("{}.jpg", file_key(id, path)))
    }

    /// Where a clip's proxy made to `spec` goes (its thumbnail beside it, as `.jpg`): named by its
    /// file as well as its id, like its thumbnail, and by the spec, so one made to another isn't
    /// taken for it.
    fn proxy_path(
        &self,
        id: i64,
        path: &Path,
        spec: &clipper_capture::proxy::ProxySpec,
    ) -> PathBuf {
        self.proxies.join(format!(
            "{}-v{}-{}k.mp4",
            file_key(id, path),
            spec.version,
            spec.video_kbps
        ))
    }

    /// Removes the proxies made for a clip, once it's sent or deleted.
    fn remove_proxies(&self, id: i64, path: &Path) {
        let prefix = format!("{}-", file_key(id, path));
        let Ok(entries) = std::fs::read_dir(&self.proxies) else {
            return;
        };
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().starts_with(&prefix) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }

    /// Makes a clip's thumbnail in the background, unless it's already being made.
    fn make_thumbnail(&self, app: &AppHandle, id: i64, path: &Path, duration_sec: f64) {
        if !self
            .making_thumbnails
            .lock()
            .unwrap()
            .insert(path.to_owned())
        {
            return;
        }
        let (app, path, out) = (app.clone(), path.to_owned(), self.thumbnail_path(id, path));
        std::thread::spawn(move || {
            let made = clipper_capture::video::thumbnail::jpeg(
                &path,
                duration_sec / 2.0,
                LOCAL_THUMBNAIL_MAX_WIDTH,
            )
            .and_then(|jpeg| {
                std::fs::create_dir_all(out.parent().unwrap_or(Path::new(".")))
                    .and_then(|()| std::fs::write(&out, jpeg))
                    .map_err(|error| error.to_string())
            });
            let clips = app.state::<Clips>();
            // Deleted or sent while it was being made: whatever cleared its thumbnail did so before
            // this one was written, so it's removed here. `out` is named by this clip's file as
            // well as its id, so it's never a later clip's that was given the same id. One that
            // failed may be half written, so it goes too.
            let wanted = matches!(
                clips.with(|store| store.get(id)),
                Ok(Some(clip)) if clip.state != ClipState::Sent && Path::new(&clip.path) == path
            );
            if made.is_err() || !wanted {
                let _ = std::fs::remove_file(&out);
            }
            match made {
                Ok(()) => clips.changed(&app),
                // Left in the set, so it isn't tried again on every listing: the clip lists without
                // one until Clipper restarts.
                Err(error) => {
                    tracing::warn!(id, %error, "couldn't make the clip's thumbnail");
                    return;
                }
            }
            clips.making_thumbnails.lock().unwrap().remove(&path);
        });
    }

    /// Deletes a clip's file from this PC, and forgets it. Not one that's on its way up.
    pub fn delete_local(&self, app: &AppHandle, id: i64) -> Result<(), String> {
        let read = |error: rusqlite::Error| format!("Couldn't read the clip queue: {error}");
        let clip_path = {
            // Held from the check until it's forgotten, so an upload can't queue it in between and
            // then find its file gone. The file goes first: if Windows won't let it go (it's open
            // somewhere), the clip stays listed, to try again.
            let store = self.store.lock().unwrap_or_else(|e| e.into_inner());
            let Some(clip) = store.get(id).map_err(read)? else {
                return Ok(());
            };
            if !matches!(clip.state, ClipState::Saved | ClipState::Failed) {
                return Err("It's being uploaded, so it can't be deleted now.".into());
            }
            match std::fs::remove_file(&clip.path) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(format!("Couldn't delete {}: {error}", clip.path)),
            }
            store.remove_unsent(id).map_err(read)?;
            tracing::info!(id, path = clip.path, "deleted a clip from this PC");
            clip.path
        };
        let _ = std::fs::remove_file(self.thumbnail_path(id, Path::new(&clip_path)));
        self.remove_proxies(id, Path::new(&clip_path));
        self.changed(app);
        Ok(())
    }

    /// Queues a clip that wasn't uploaded, or whose upload failed.
    pub fn upload(&self, app: &AppHandle, id: i64) -> Result<(), String> {
        if self.with(|store| store.queue(id))? {
            self.changed(app);
            self.wake.notify_one();
        }
        Ok(())
    }

    /// Whether a game from the list is being recorded: uploading stops while one is, and starts
    /// again (from the parts the service has) once it isn't.
    pub fn set_playing(&self, app: &AppHandle, playing: bool) {
        if self
            .playing
            .send_if_modified(|current| std::mem::replace(current, playing) != playing)
        {
            tracing::info!(
                playing,
                "uploads {}",
                if playing { "wait" } else { "resume" }
            );
            self.changed(app);
        }
    }

    /// Something worth trying the queue again for, like signing in.
    pub fn retry_now(&self) {
        self.wake.notify_one();
    }

    /// Where a clip on this PC is, to save a copy of: not one that's been uploaded (and deleted).
    pub fn local_clip_path(&self, id: i64) -> Result<PathBuf, String> {
        self.with(|store| store.get(id))?
            .filter(|clip| !matches!(clip.state, ClipState::Sent))
            .map(|clip| PathBuf::from(clip.path))
            .ok_or_else(|| "That clip isn't on this PC anymore".into())
    }

    fn with<T>(&self, f: impl FnOnce(&Store) -> rusqlite::Result<T>) -> Result<T, String> {
        let store = self.store.lock().unwrap_or_else(|e| e.into_inner());
        f(&store).map_err(|error| format!("Couldn't read the clip queue: {error}"))
    }

    /// Updates a clip, logging rather than failing if the database won't take it.
    fn update(&self, f: impl FnOnce(&Store) -> rusqlite::Result<()>) {
        if let Err(error) = self.with(f) {
            tracing::error!(%error, "couldn't update the clip queue");
        }
    }

    fn changed(&self, app: &AppHandle) {
        let _ = app.emit(CHANGED_EVENT, ());
    }
}

impl TokenSource for Account {
    fn token(&self) -> impl std::future::Future<Output = Result<Option<String>, String>> + Send {
        Account::token(self)
    }
}

/// Uploads queued clips for as long as the app runs.
pub fn start_worker(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let clips = app.state::<Clips>();
        let Some(service) = clips.service.clone() else {
            tracing::warn!("no CLIPPER_SERVICE_URL, so clips aren't uploaded");
            return;
        };
        let mut playing = clips.playing.subscribe();
        let mut failures = 0u32;
        loop {
            // Holds a lock on the value, so it's dropped (`let _`) right away.
            let _ = playing.wait_for(|playing| !playing).await;
            let next = match clips.with(|store| store.next_to_upload()) {
                Ok(next) => next,
                Err(error) => {
                    tracing::error!(%error, "couldn't read the clip queue");
                    None
                }
            };
            let Some(clip) = next else {
                clips.wake.notified().await;
                continue;
            };
            let id = clip.id;
            let next = tokio::select! {
                next = upload_clip(&app, &clips, &service, clip) => next,
                // Dropping the upload cancels the parts in flight; the next try starts from the
                // parts the service has.
                _ = playing.wait_for(|playing| *playing) => {
                    tracing::info!(id, "a game's being recorded, so the upload waits until it isn't");
                    clips.update(|store| store.set_state(id, ClipState::Queued, None));
                    clips.changed(&app);
                    continue;
                }
            };
            match next {
                Next::Go => failures = 0,
                Next::WaitForSignIn => wait(&clips.wake, Duration::from_secs(300)).await,
                Next::Backoff => {
                    failures += 1;
                    // 30 s, 1 min, 2 min… up to 15 min, or sooner if woken.
                    let secs = 15u64 << failures.min(6);
                    wait(&clips.wake, Duration::from_secs(secs.min(900))).await;
                }
            }
        }
    });
}

async fn wait(wake: &Notify, at_most: Duration) {
    let _ = tokio::time::timeout(at_most, wake.notified()).await;
}

enum Next {
    Go,
    WaitForSignIn,
    Backoff,
}

async fn upload_clip(app: &AppHandle, clips: &Clips, service: &Service, clip: Clip) -> Next {
    let id = clip.id;
    let fail = |message: &str| {
        tracing::warn!(id, message, "clip upload failed");
        clips.update(|store| store.set_state(id, ClipState::Failed, Some(message)));
        clips.changed(app);
        Next::Go
    };

    let path = PathBuf::from(&clip.path);
    let (checksum, size_bytes, duration_sec) =
        match (clip.checksum_crc64nvme, clip.size_bytes, clip.duration_sec) {
            (Some(checksum), Some(size), Some(duration)) => (checksum, size, duration),
            _ => match describe_file(&path).await {
                Ok((checksum, size, duration)) => {
                    clips.update(|store| store.set_file(id, &checksum, size, duration));
                    (checksum, size, duration)
                }
                Err(message) => return fail(&message),
            },
        };

    clips.update(|store| store.set_state(id, ClipState::Uploading, None));
    clips.changed(app);
    let media = FileMedia {
        clips,
        id,
        path: path.clone(),
        duration_sec,
    };
    let upload = upload::Clip {
        path,
        checksum_crc64nvme: checksum,
        size_bytes,
        duration_sec,
        game: clip.game,
        recorded_at: Some(clip.saved_at),
    };
    let account = app.state::<Account>();
    let uploaded = upload::upload(
        service,
        account.inner(),
        &upload,
        &media,
        |clip_id| {
            clips.update(|store| store.set_clip_id(id, clip_id));
            clips.changed(app);
        },
        |bytes| {
            clips.update(|store| store.set_uploaded_bytes(id, bytes));
            clips.changed(app);
        },
    )
    .await;
    let result = match uploaded {
        Ok(clip_id) => upload::process(service, account.inner(), &clip_id)
            .await
            .map(|processed| (clip_id, processed)),
        Err(error) => Err(error),
    };

    let (state, error, next) = match result {
        Ok((clip_id, processed)) => {
            match processed {
                ProcessedClip::Processing { stage, .. } => {
                    tracing::info!(id, clip_id, ?stage, "clip sent")
                }
                // The original is uploaded, for its owner to cut by hand: sent all the same.
                ProcessedClip::AiDisabled => {
                    tracing::info!(id, clip_id, "clip sent; AI clips are off")
                }
            }
            // The service keeps the original, which can be edited and downloaded there.
            delete_file(id, &upload.path);
            // Follow it through the pipeline from now, rather than from the next poll.
            app.state::<ResultsState>().refresh();
            (ClipState::Sent, None, Next::Go)
        }
        Err(error @ UploadError::SignedOut) => (
            ClipState::Queued,
            Some(error.to_string()),
            Next::WaitForSignIn,
        ),
        Err(UploadError::Retry(message)) => {
            tracing::warn!(id, message, "clip upload will be tried again");
            (ClipState::Queued, Some(message), Next::Backoff)
        }
        Err(UploadError::Failed(message)) => return fail(&message),
    };
    clips.update(|store| store.set_state(id, state, error.as_deref()));
    if state == ClipState::Sent {
        // Only once it's marked sent: a thumbnail still being made sees that and removes its own
        // file, and one written before then is removed here, so neither is left behind.
        let _ = std::fs::remove_file(clips.thumbnail_path(id, &upload.path));
        clips.remove_proxies(id, &upload.path);
    }
    clips.changed(app);
    next
}

/// Deletes a sent clip's file. The clip stays listed, as sent: the service has the original, so a
/// file that won't go (open in a player, say) is only logged, and left for the user.
fn delete_file(id: i64, path: &Path) {
    match std::fs::remove_file(path) {
        Ok(()) => tracing::info!(id, path = %path.display(), "deleted the sent clip's file"),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => {
            tracing::warn!(id, %error, path = %path.display(), "couldn't delete the sent clip's file")
        }
    }
}

/// A clip's id and file, as a name for what's made from it: by its file as well as its id, since
/// SQLite gives a deleted clip's id to the next one.
fn file_key(id: i64, path: &Path) -> String {
    // FNV-1a, so the name stays the same across runs (and Rust versions).
    let hash = path
        .as_os_str()
        .as_encoded_bytes()
        .iter()
        .fold(0xcbf2_9ce4_8422_2325_u64, |hash, &byte| {
            (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
        });
    format!("{id}-{hash:016x}")
}

/// A saved clip's file, which its proxy and thumbnail are made from as it uploads.
struct FileMedia<'a> {
    clips: &'a Clips,
    id: i64,
    path: PathBuf,
    duration_sec: f64,
}

/// Sets a flag when dropped: a proxy being made stops if its upload does (a game started).
struct CancelOnDrop(Arc<AtomicBool>);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

impl ClipMedia for FileMedia<'_> {
    /// Made with Media Foundation on a background thread (it takes a few seconds a minute of
    /// recording), with the thumbnail from the same decode, and kept until the clip's sent.
    async fn proxy(&self, spec: &clipper_contracts::ProxySpec) -> Result<MadeProxy, String> {
        let spec = capture_spec(spec)?;
        let out = self.clips.proxy_path(self.id, &self.path, &spec);
        let jpeg = out.with_extension("jpg");
        if out.is_file() {
            return Ok(MadeProxy {
                path: out,
                thumbnail: std::fs::read(&jpeg).ok(),
            });
        }
        let cancel = Arc::new(AtomicBool::new(false));
        let _cancel = CancelOnDrop(cancel.clone());
        let (path, duration_sec, made) = (self.path.clone(), self.duration_sec, out.clone());
        let started = std::time::Instant::now();
        let thumbnail = tauri::async_runtime::spawn_blocking(move || {
            if let Some(dir) = made.parent() {
                std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
            }
            // Only a whole proxy is ever at `made`, for the next try to take.
            let partial = made.with_extension("partial.mp4");
            let proxy = clipper_capture::proxy::make(
                &path,
                &partial,
                &spec,
                clipper_capture::proxy::ThumbnailSpec {
                    at_sec: duration_sec / 2.0,
                    max_width: THUMBNAIL_MAX_WIDTH,
                },
                &cancel,
            )
            .map_err(|error| error.to_string())?;
            let _ = std::fs::write(made.with_extension("jpg"), &proxy.thumbnail);
            std::fs::rename(&partial, &made).map_err(|error| error.to_string())?;
            Ok::<_, String>(proxy.thumbnail)
        })
        .await
        .map_err(|error| format!("making the proxy stopped: {error}"))??;
        tracing::info!(id = self.id, elapsed = ?started.elapsed(), "made the clip's proxy");
        Ok(MadeProxy {
            path: out,
            thumbnail: Some(thumbnail),
        })
    }

    async fn thumbnail(&self) -> Option<Vec<u8>> {
        thumbnail(self.id, &self.path, self.duration_sec).await
    }
}

/// The service's spec as the encoder takes it.
fn capture_spec(
    spec: &clipper_contracts::ProxySpec,
) -> Result<clipper_capture::proxy::ProxySpec, String> {
    let small = |name: &str, value: i64| {
        u32::try_from(value)
            .map_err(|_| format!("the proxy spec's {name} ({value}) is out of range"))
    };
    Ok(clipper_capture::proxy::ProxySpec {
        max_width: small("maxWidth", spec.max_width)?,
        max_height: small("maxHeight", spec.max_height)?,
        fps: small("fps", spec.fps)?,
        gop: small("gop", spec.gop)?,
        video_kbps: small("videoKbps", spec.video_kbps)?,
        max_video_kbps: small("maxVideoKbps", spec.max_video_kbps)?,
        audio_kbps: small("audioKbps", spec.audio_kbps)?,
        max_bytes: u64::try_from(spec.max_bytes).map_err(|_| {
            format!(
                "the proxy spec's maxBytes ({}) is out of range",
                spec.max_bytes
            )
        })?,
        version: small("version", spec.version)?,
    })
}

/// A frame from the middle of the clip, which the service lists its original by. The clip uploads
/// fine without one, so one that can't be made is only logged.
async fn thumbnail(id: i64, path: &Path, duration_sec: f64) -> Option<Vec<u8>> {
    let owned = path.to_owned();
    let made = tauri::async_runtime::spawn_blocking(move || {
        clipper_capture::video::thumbnail::jpeg(&owned, duration_sec / 2.0, THUMBNAIL_MAX_WIDTH)
    })
    .await;
    match made {
        Ok(Ok(jpeg)) => Some(jpeg),
        Ok(Err(error)) => {
            tracing::warn!(id, %error, "couldn't make the clip's thumbnail");
            None
        }
        Err(error) => {
            tracing::warn!(id, %error, "making the clip's thumbnail stopped");
            None
        }
    }
}

/// A saved clip's checksum, size and duration.
async fn describe_file(path: &Path) -> Result<(String, u64, f64), String> {
    if !path.exists() {
        return Err("The clip's file isn't there anymore".into());
    }
    let (checksum, size) = checksum::crc64nvme_file(path)
        .await
        .map_err(|error| format!("Couldn't read the clip: {error}"))?;
    let owned = path.to_owned();
    let duration = tauri::async_runtime::spawn_blocking(move || mp4::duration_sec(&owned))
        .await
        .ok()
        .flatten()
        .ok_or("Couldn't tell how long the clip is. Is it an MP4?")?;
    Ok((checksum, size, duration))
}
