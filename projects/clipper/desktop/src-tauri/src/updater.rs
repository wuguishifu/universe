//! Updating Clipper (tauri-plugin-updater), from apps-directory-web's update endpoint for Tauri
//! apps (`$APPS_DIRECTORY_WEB_BASE_URL/api/tauri/<identifier>/update`).
//!
//! It checks shortly after launch and every few hours, and again when the update settings change
//! or the UI asks. A new version is downloaded straight away with **Automatically download new
//! updates** on (the default), or when the UI asks, and verified against the public key in the
//! app's config. It's kept on disk until it's installed: from the UI, or at the next launch
//! (`install_pending`), before recording starts. Installing runs the NSIS installer, which ends
//! Clipper and starts the new version.
//!
//! Only release builds have the updater's config (the release workflow adds it, with the public
//! key), and only builds that know apps-directory-web's URL know where to ask, so any other build
//! never checks.

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Url};
use tauri_plugin_updater::{Update, Updater, UpdaterExt};
use tokio::sync::Notify;

use crate::settings::UpdateSettings;

/// Sent with the new [`UpdateStatus`] whenever it changes.
pub const CHANGED_EVENT: &str = "update-changed";
/// How long after launch the first check waits, so it doesn't compete with starting up.
const FIRST_CHECK: Duration = Duration::from_secs(10);
/// How often to check after that: Clipper can run in the tray for days.
const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);
/// How often a download's progress is sent to the UI.
const PROGRESS_EVERY: Duration = Duration::from_millis(250);
/// The downloaded update, in the app's local data folder: the endpoint's answer, which the
/// update is restored from at launch, and the installer.
const PENDING_DIR: &str = "updates";
const PENDING_RELEASE: &str = "pending.json";
const PENDING_INSTALLER: &str = "pending-installer.exe";

/// What the UI shows. Mirrored by `UpdateStatus` in src/modules/tauri/lib/commands.ts.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub current_version: String,
    /// Off in a build that doesn't update itself (see the module's docs).
    pub enabled: bool,
    pub checking: bool,
    /// When it last asked, in milliseconds since the Unix epoch.
    pub last_checked: Option<i64>,
    /// Why the last check failed, until one succeeds.
    pub check_error: Option<String>,
    /// The newer version there is, if any.
    pub update: Option<AvailableUpdate>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailableUpdate {
    pub version: String,
    /// The release's notes (Markdown).
    pub notes: Option<String>,
    /// When it was released (RFC 3339).
    pub date: Option<String>,
    pub download: Download,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Download {
    NotStarted,
    Downloading {
        downloaded: u64,
        total: Option<u64>,
    },
    /// Downloaded and verified: ready to install.
    Ready,
    Failed {
        message: String,
    },
    /// The installer's starting, and Clipper's about to end.
    Installing,
}

pub struct Updates {
    status: Mutex<UpdateStatus>,
    /// The plugin's update for the version in `status`, which downloads and installs it.
    update: Mutex<Option<Update>>,
    /// The update settings as last seen, so a change to them checks again.
    settings: Mutex<UpdateSettings>,
    /// Woken to check now rather than at the next interval.
    wake: Notify,
    /// Held while downloading, so there's only ever one download.
    downloading: tokio::sync::Mutex<()>,
    pending_dir: PathBuf,
}

impl Updates {
    pub fn new(app: &AppHandle, settings: &UpdateSettings) -> tauri::Result<Self> {
        Ok(Self {
            status: Mutex::new(UpdateStatus {
                current_version: app.package_info().version.to_string(),
                enabled: enabled(app),
                checking: false,
                last_checked: None,
                check_error: None,
                update: None,
            }),
            update: Mutex::new(None),
            settings: Mutex::new(settings.clone()),
            wake: Notify::new(),
            downloading: tokio::sync::Mutex::new(()),
            pending_dir: app.path().app_local_data_dir()?.join(PENDING_DIR),
        })
    }

    pub fn status(&self) -> UpdateStatus {
        self.status
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    /// Checks now rather than at the next interval.
    pub fn check_now(&self) {
        self.wake.notify_one();
    }

    /// The UI's settings changed: if the update settings did, checks again with them (another
    /// channel, or downloading now that it's switched on).
    pub fn settings_changed(&self, settings: &UpdateSettings) {
        let mut seen = self.settings.lock().unwrap_or_else(|e| e.into_inner());
        if *seen != *settings {
            *seen = settings.clone();
            self.wake.notify_one();
        }
    }

    fn update_settings(&self) -> UpdateSettings {
        self.settings
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn change(&self, app: &AppHandle, change: impl FnOnce(&mut UpdateStatus)) {
        let status = {
            let mut status = self.status.lock().unwrap_or_else(|e| e.into_inner());
            change(&mut status);
            status.clone()
        };
        let _ = app.emit(CHANGED_EVENT, status);
    }

    /// Sets `version`'s download state, if it's still the update there is: a check can find a
    /// newer version while an older one's downloading.
    fn set_download(&self, app: &AppHandle, version: &str, download: Download) {
        self.change(app, |status| {
            if let Some(update) = status
                .update
                .as_mut()
                .filter(|update| update.version == version)
            {
                update.download = download;
            }
        });
    }

    fn pending_release(&self) -> PathBuf {
        self.pending_dir.join(PENDING_RELEASE)
    }

    fn pending_installer(&self) -> PathBuf {
        self.pending_dir.join(PENDING_INSTALLER)
    }

    /// The downloaded update's endpoint answer and installer, if there is one.
    fn read_pending(&self) -> Option<(serde_json::Value, Vec<u8>)> {
        let release = std::fs::read(self.pending_release()).ok()?;
        let release = serde_json::from_slice(&release).ok()?;
        let installer = std::fs::read(self.pending_installer()).ok()?;
        Some((release, installer))
    }

    /// Keeps a downloaded update, the installer first, so a release file is only ever next to
    /// its whole installer.
    fn write_pending(&self, update: &Update, installer: &[u8]) -> std::io::Result<()> {
        self.remove_pending();
        std::fs::create_dir_all(&self.pending_dir)?;
        let partial = self
            .pending_dir
            .join(format!("{PENDING_INSTALLER}.partial"));
        std::fs::write(&partial, installer)?;
        std::fs::rename(&partial, self.pending_installer())?;
        std::fs::write(
            self.pending_release(),
            serde_json::to_vec(&update.raw_json).map_err(std::io::Error::other)?,
        )
    }

    fn remove_pending(&self) {
        for path in [self.pending_release(), self.pending_installer()] {
            match std::fs::remove_file(&path) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                    tracing::warn!(error = %e, path = %path.display(), "couldn't remove a downloaded update");
                }
                _ => {}
            }
        }
    }
}

/// Whether this build updates itself: it has the updater's config (with the public key), which
/// only release builds do, and knows apps-directory-web's URL.
pub fn enabled(app: &AppHandle) -> bool {
    app.config().plugins.0.contains_key("updater") && base_url().is_some()
}

/// apps-directory-web's URL: `APPS_DIRECTORY_WEB_BASE_URL` when Clipper runs, else when it was
/// built.
fn base_url() -> Option<String> {
    std::env::var("APPS_DIRECTORY_WEB_BASE_URL")
        .ok()
        .or_else(|| option_env!("APPS_DIRECTORY_WEB_BASE_URL").map(str::to_owned))
        .map(|url| url.trim_end_matches('/').to_owned())
        .filter(|url| !url.is_empty())
}

/// The update endpoint's URL for this app, version and channel.
fn endpoint(app: &AppHandle, settings: &UpdateSettings) -> Result<Url, String> {
    let base = base_url().ok_or("This build of Clipper doesn't know where to check for updates")?;
    let mut url = Url::parse(&format!(
        "{base}/api/tauri/{}/update",
        app.config().identifier
    ))
    .map_err(|e| format!("The update URL isn't valid: {e}"))?;
    // Tauri's names: `darwin` for macOS.
    let target = match std::env::consts::OS {
        "macos" => "darwin",
        os => os,
    };
    url.query_pairs_mut()
        .append_pair("target", target)
        .append_pair("arch", std::env::consts::ARCH)
        .append_pair("current_version", &app.package_info().version.to_string())
        .append_pair(
            "channel",
            if settings.prereleases {
                "prerelease"
            } else {
                "stable"
            },
        );
    Ok(url)
}

fn updater(app: &AppHandle, settings: &UpdateSettings) -> Result<Updater, String> {
    let stop = app.clone();
    app.updater_builder()
        .endpoints(vec![endpoint(app, settings)?])
        .map_err(|e| e.to_string())?
        // The installer ends Clipper with `exit`, which skips the run loop's own stop.
        .on_before_exit(move || crate::stop_recording(&stop))
        .build()
        .map_err(|e| e.to_string())
}

/// Installs an update downloaded before Clipper was last closed, if there's one newer than this
/// version and it still verifies, which ends Clipper and starts the new version. Called at launch,
/// before recording starts. Needs no network: the update's restored from the endpoint's answer
/// that was kept with it.
pub fn install_pending(app: &AppHandle) {
    let updates = app.state::<Updates>();
    if !enabled(app) {
        return;
    }
    let Some((release, installer)) = updates.read_pending() else {
        return;
    };
    let update = updater(app, &updates.update_settings())
        .and_then(|updater| updater.restore_update(release).map_err(|e| e.to_string()));
    match update {
        Ok(Some(update)) => {
            tracing::info!(
                version = update.version,
                "installing the update downloaded before"
            );
            // Exits Clipper if the installer starts.
            if let Err(error) = update.install(&installer) {
                tracing::error!(%error, "couldn't install the downloaded update");
                updates.remove_pending();
            }
        }
        // This version or older: it's been installed.
        Ok(None) => updates.remove_pending(),
        Err(error) => {
            tracing::error!(%error, "couldn't read the downloaded update");
            updates.remove_pending();
        }
    }
}

/// Checks [`FIRST_CHECK`] after launch, then every [`CHECK_EVERY`] or when woken.
pub fn start(app: AppHandle) {
    if !enabled(&app) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let updates = app.state::<Updates>();
        tokio::select! {
            _ = tokio::time::sleep(FIRST_CHECK) => {}
            _ = updates.wake.notified() => {}
        }
        loop {
            check(&app).await;
            tokio::select! {
                _ = tokio::time::sleep(CHECK_EVERY) => {}
                _ = updates.wake.notified() => {}
            }
        }
    });
}

async fn check(app: &AppHandle) {
    let updates = app.state::<Updates>();
    let settings = updates.update_settings();
    updates.change(app, |status| status.checking = true);

    let found = match updater(app, &settings) {
        Ok(updater) => updater.check().await.map_err(|e| e.to_string()),
        Err(error) => Err(error),
    };
    let now = chrono::Utc::now().timestamp_millis();
    let update = match found {
        Ok(update) => update,
        Err(error) => {
            tracing::warn!(%error, "couldn't check for updates");
            updates.change(app, |status| {
                status.checking = false;
                status.last_checked = Some(now);
                status.check_error = Some(error);
            });
            return;
        }
    };

    let Some(update) = update else {
        tracing::debug!("Clipper is up to date");
        *updates.update.lock().unwrap_or_else(|e| e.into_inner()) = None;
        updates.remove_pending();
        updates.change(app, |status| {
            status.checking = false;
            status.last_checked = Some(now);
            status.check_error = None;
            status.update = None;
        });
        return;
    };

    // The same version as before keeps its download where it is; another one starts over, as
    // does one already downloaded (by an earlier run) that doesn't verify.
    let previous = updates
        .status()
        .update
        .filter(|previous| previous.version == update.version)
        .map(|previous| previous.download)
        .filter(|download| !matches!(download, Download::Failed { .. }));
    let mut download = previous.unwrap_or_else(|| match updates.read_pending() {
        Some((release, installer))
            if release.get("version").and_then(|v| v.as_str()) == Some(update.version.as_str())
                && update.verify(&installer).is_ok() =>
        {
            Download::Ready
        }
        _ => Download::NotStarted,
    });
    tracing::info!(
        version = update.version,
        ?download,
        "an update is available"
    );

    let mut available = AvailableUpdate {
        version: update.version.clone(),
        notes: update.body.clone().filter(|notes| !notes.trim().is_empty()),
        date: update
            .raw_json
            .get("pub_date")
            .and_then(|date| date.as_str())
            .map(str::to_owned),
        download: download.clone(),
    };
    // Waits while a download is being saved.
    *updates.update.lock().unwrap_or_else(|e| e.into_inner()) = Some(update);
    updates.change(app, |status| {
        // The same version's download can have moved on since it was read above (to Ready,
        // say, while this waited): keep where it is now.
        if let Some(now) = status
            .update
            .as_ref()
            .filter(|current| current.version == available.version)
            .map(|current| current.download.clone())
            .filter(|now| !matches!(now, Download::Failed { .. }))
        {
            available.download = now;
        }
        download = available.download.clone();
        status.checking = false;
        status.last_checked = Some(now);
        status.check_error = None;
        status.update = Some(available);
    });

    if download == Download::NotStarted && settings.auto_download {
        start_download(app);
    }
}

/// Downloads the available update in the background, unless it's downloading or downloaded.
pub fn start_download(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let updates = app.state::<Updates>();
        let Ok(downloading) = updates.downloading.try_lock() else {
            return;
        };
        let Some(update) = updates
            .update
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
        else {
            return;
        };
        if matches!(
            updates.status().update.map(|u| u.download),
            Some(Download::Ready | Download::Installing)
        ) {
            return;
        }

        let version = update.version.clone();
        tracing::info!(version, "downloading the update");
        updates.set_download(
            &app,
            &version,
            Download::Downloading {
                downloaded: 0,
                total: None,
            },
        );
        let mut downloaded = 0u64;
        let mut last_sent = Instant::now();
        let result = update
            .download(
                |chunk, total| {
                    downloaded += chunk as u64;
                    if last_sent.elapsed() >= PROGRESS_EVERY {
                        last_sent = Instant::now();
                        updates.set_download(
                            &app,
                            &version,
                            Download::Downloading { downloaded, total },
                        );
                    }
                },
                || {},
            )
            .await;

        // `download` verified it against the public key. It's kept only if it's still the update
        // there is: a check since can have found another version, or none (another channel, say),
        // and anything kept installs at the next launch. Saved under the update's lock, so a check
        // can't clear or replace the update in between.
        let result = result
            .map_err(|e| format!("Couldn't download the update: {e}"))
            .and_then(|installer| {
                let current = updates.update.lock().unwrap_or_else(|e| e.into_inner());
                if current
                    .as_ref()
                    .is_none_or(|current| current.version != version)
                {
                    return Ok(false);
                }
                updates
                    .write_pending(&update, &installer)
                    .map(|()| true)
                    .map_err(|e| format!("Couldn't save the update: {e}"))
            });
        match result {
            Ok(false) => {
                tracing::info!(
                    version,
                    "dropped the download: it isn't the update any more"
                );
            }
            Ok(true) => {
                tracing::info!(version, "downloaded the update");
                updates.set_download(&app, &version, Download::Ready);
                crate::tray::notify(
                    &app,
                    &format!("Clipper {version} is ready to install"),
                    "Install it from Settings → Update, or it installs the next time Clipper's reopened.",
                );
            }
            Err(message) => {
                tracing::error!(%message, "couldn't download the update");
                updates.set_download(&app, &version, Download::Failed { message });
            }
        }

        // A check found a newer version while this one downloaded, and didn't start it because
        // this download held the lock.
        drop(downloading);
        let newer = updates
            .status()
            .update
            .is_some_and(|u| u.version != version && u.download == Download::NotStarted);
        if newer && updates.update_settings().auto_download {
            start_download(&app);
        }
    });
}

/// Installs the downloaded update, which ends Clipper and starts the new version. Returns only if
/// it couldn't.
pub fn install(app: &AppHandle) -> Result<(), String> {
    let updates = app.state::<Updates>();
    let update = updates
        .update
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
        .ok_or("There's no update to install")?;
    let installer = match updates.read_pending() {
        Some((release, installer))
            if release.get("version").and_then(|v| v.as_str()) == Some(update.version.as_str()) =>
        {
            installer
        }
        _ => return Err("The update isn't downloaded yet".into()),
    };

    tracing::info!(version = update.version, "installing the update");
    updates.set_download(app, &update.version, Download::Installing);
    // Exits Clipper if the installer starts.
    let error = match update.install(&installer) {
        Ok(()) => return Ok(()),
        Err(error) => format!("Couldn't install the update: {error}"),
    };
    tracing::error!(%error, "couldn't install the update");
    // A download that doesn't verify any more is gone; download it again.
    updates.remove_pending();
    updates.set_download(
        app,
        &update.version,
        Download::Failed {
            message: error.clone(),
        },
    );
    Err(error)
}
