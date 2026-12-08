//! What clipper-service has made of the clips sent from here: the signed-in user's latest clips and
//! where each is in the pipeline (`GET /api/clips/recent`), polled as the user. Often while any of
//! them is still going through, rarely once they're all done, and right away when something
//! changes (a sign-in, a clip sent, the window coming to the front). The UI matches them to the
//! local clips by ID.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use clipper_contracts::{ClipStatus, PipelineStage};
use clipper_uploader::service::{Service, ServiceError};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Notify;

use crate::account::Account;
use crate::clips::service_url;

/// Sent with no payload whenever the results change.
pub const CHANGED_EVENT: &str = "results-changed";
/// How many of the latest clips are asked for.
const RECENT: u32 = 50;
/// How often to ask while any clip is still going through the pipeline.
const BUSY_POLL: Duration = Duration::from_secs(3);
/// How often to ask once every clip is done: only to catch changes made elsewhere.
const IDLE_POLL: Duration = Duration::from_secs(60);

/// Mirrored by `Results` in src/modules/tauri/lib/commands.ts.
#[derive(Clone, Serialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Results {
    /// Built without a clipper-service URL.
    Unconfigured,
    Connecting,
    SignedOut,
    /// Signed in, without a `clipper` grant.
    NoAccess,
    Live {
        /// By clip ID.
        clips: HashMap<String, ClipStatus>,
    },
    Unavailable {
        message: String,
    },
}

pub struct ResultsState {
    latest: Mutex<Results>,
    /// Woken to ask again now rather than at the next poll.
    wake: Notify,
}

impl ResultsState {
    pub fn new() -> Self {
        Self {
            latest: Mutex::new(Results::Connecting),
            wake: Notify::new(),
        }
    }

    pub fn latest(&self) -> Results {
        self.latest
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    /// Something may have changed (signed in or out, a clip sent, the window shown): ask now.
    pub fn refresh(&self) {
        self.wake.notify_one();
    }

    fn set(&self, app: &AppHandle, results: Results) {
        *self.latest.lock().unwrap_or_else(|e| e.into_inner()) = results;
        let _ = app.emit(CHANGED_EVENT, ());
    }
}

/// Follows the results for as long as the app runs.
pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let state = app.state::<ResultsState>();
        let Some(url) = service_url() else {
            state.set(&app, Results::Unconfigured);
            return;
        };
        let service = Service::new(&url);
        let mut failures = 0u32;
        loop {
            let results = fetch(&app, &service).await;
            let wait = match &results {
                Results::Live { clips } => {
                    failures = 0;
                    if clips.values().any(going_through) {
                        BUSY_POLL
                    } else {
                        IDLE_POLL
                    }
                }
                Results::Unavailable { message } => {
                    tracing::warn!(message, "couldn't get the results");
                    failures += 1;
                    Duration::from_secs((5u64 << failures.min(6)).min(300))
                }
                // Waits for a sign-in, which wakes it.
                _ => IDLE_POLL,
            };
            state.set(&app, results);
            let _ = tokio::time::timeout(wait, state.wake.notified()).await;
        }
    });
}

async fn fetch(app: &AppHandle, service: &Service) -> Results {
    let token = match app.state::<Account>().token().await {
        Ok(Some(token)) => token,
        Ok(None) => return Results::SignedOut,
        Err(message) => {
            return Results::Unavailable {
                message: format!("Couldn't refresh your session: {message}"),
            };
        }
    };
    read(service.recent(&token, RECENT).await)
}

fn read(result: Result<Vec<ClipStatus>, ServiceError>) -> Results {
    match result {
        Ok(clips) => Results::Live {
            clips: clips
                .into_iter()
                .map(|clip| (clip.clip_id.clone(), clip))
                .collect(),
        },
        Err(ServiceError::Unauthorized { status: 403, .. }) => Results::NoAccess,
        Err(ServiceError::Unauthorized { .. }) => Results::SignedOut,
        Err(error) => Results::Unavailable {
            message: error.to_string(),
        },
    }
}

/// Whether a clip is still in the pipeline, so its stage and cuts are about to change.
fn going_through(clip: &ClipStatus) -> bool {
    clip.pipeline.as_ref().is_some_and(|pipeline| {
        matches!(
            pipeline.stage,
            PipelineStage::Proxying | PipelineStage::Analyzing | PipelineStage::Cutting
        )
    })
}

#[cfg(test)]
mod tests {
    use clipper_contracts::ErrorBody;

    use super::*;

    fn clip(stage: &str) -> ClipStatus {
        serde_json::from_value(serde_json::json!({
            "clipId": "0193a4f0-0000-7000-8000-000000000001",
            "durationSec": 120.5,
            "pipeline": {
                "stage": stage, "clipJobId": "j1", "runId": "r1", "cuts": [],
                "updatedAt": "2026-12-06T01:02:03.000Z"
            }
        }))
        .unwrap()
    }

    #[test]
    fn polls_often_only_while_a_clip_is_going_through() {
        assert!(going_through(&clip("analyzing")));
        assert!(!going_through(&clip("ready")));
        assert!(!going_through(&clip("failed")));
    }

    #[test]
    fn tells_signed_out_from_no_access() {
        let unauthorized = |status| {
            Err(ServiceError::Unauthorized {
                status,
                message: "nope".into(),
            })
        };
        assert!(matches!(read(unauthorized(401)), Results::SignedOut));
        assert!(matches!(read(unauthorized(403)), Results::NoAccess));
        let rejected = Err(ServiceError::Rejected {
            status: 400,
            body: ErrorBody {
                message: "bad".into(),
                missing_parts: vec![],
            },
        });
        assert!(matches!(read(rejected), Results::Unavailable { .. }));
    }

    #[test]
    fn keys_clips_by_id() {
        let Results::Live { clips } = read(Ok(vec![clip("ready")])) else {
            panic!("not live")
        };
        assert!(clips.contains_key("0193a4f0-0000-7000-8000-000000000001"));
    }
}
