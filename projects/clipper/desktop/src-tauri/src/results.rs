//! What clipper-service has made of the clips sent from here, live: a Convex subscription to
//! `clipper/mine:recent` (the signed-in user's latest clips and where each is in the pipeline),
//! as the user, over the Convex client's websocket. The UI matches them to the local clips by ID.

use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;
use std::time::Duration;

use clipper_contracts::ClipStatus;
use convex::{AuthenticationToken, ConvexClient, ConvexClientBuilder, FunctionResult};
use futures::StreamExt;
use serde::Serialize;
use serde_json::Value as Json;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Notify;

use crate::account::{Account, convex_url};

/// Sent with no payload whenever the results change.
pub const CHANGED_EVENT: &str = "results-changed";
const QUERY: &str = "clipper/mine:recent";
/// How often the session's token is checked, to hand Convex a refreshed one before the old one
/// expires (Account refreshes it a minute before).
const TOKEN_CHECK: Duration = Duration::from_secs(30);

/// Mirrored by `Results` in src/lib/commands.ts.
#[derive(Clone, Serialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Results {
    /// Built without a Convex URL.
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
    /// Woken on a sign-in or sign-out, so Convex gets the new session straight away.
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

    /// The session changed: signed in or out.
    pub fn session_changed(&self) {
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
        let Some(url) = convex_url() else {
            state.set(&app, Results::Unconfigured);
            return;
        };
        let mut failures = 0u32;
        loop {
            if let Err(message) = follow(&app, &state, &url).await {
                tracing::warn!(message, "results subscription ended");
                state.set(&app, Results::Unavailable { message });
                failures += 1;
                let secs = (5u64 << failures.min(6)).min(300);
                let _ =
                    tokio::time::timeout(Duration::from_secs(secs), state.wake.notified()).await;
            }
        }
    });
}

/// One client and subscription, until something ends it. The client reconnects on its own, and
/// asks `fetch_token` for the session each time.
async fn follow(app: &AppHandle, state: &ResultsState, url: &str) -> Result<(), String> {
    let mut client: ConvexClient = ConvexClientBuilder::new(url)
        .with_client_id("clipper-desktop")
        .build()
        .await
        .map_err(|error| format!("Couldn't connect to Convex: {error}"))?;
    let mut sent = app.state::<Account>().token().await.ok().flatten();
    client
        .set_auth_callback(Some(fetch_token(app.clone())))
        .await;
    let mut results = client
        .subscribe(QUERY, BTreeMap::new())
        .await
        .map_err(|error| format!("Couldn't follow your clips: {error}"))?;

    loop {
        tokio::select! {
            result = results.next() => {
                let Some(result) = result else {
                    return Err("Convex stopped sending your clips".into());
                };
                state.set(app, read(result));
            }
            () = state.wake.notified() => {
                sent = app.state::<Account>().token().await.ok().flatten();
                client.set_auth_callback(Some(fetch_token(app.clone()))).await;
            }
            () = tokio::time::sleep(TOKEN_CHECK) => {
                let token = app.state::<Account>().token().await.ok().flatten();
                if token != sent {
                    sent = token;
                    client.set_auth_callback(Some(fetch_token(app.clone()))).await;
                }
            }
        }
    }
}

/// The session's token for Convex, or none when signed out.
fn fetch_token(app: AppHandle) -> convex::AuthTokenFetcher {
    Box::new(move |_force_refresh| {
        let app = app.clone();
        Box::pin(async move {
            Ok(match app.state::<Account>().token().await {
                Ok(Some(token)) => AuthenticationToken::User(token),
                _ => AuthenticationToken::None,
            })
        })
    })
}

fn read(result: FunctionResult) -> Results {
    match result {
        FunctionResult::Value(value) => {
            match serde_json::from_value::<Vec<ClipStatus>>(integers(value.export())) {
                Ok(clips) => Results::Live {
                    clips: clips
                        .into_iter()
                        .map(|clip| (clip.clip_id.clone(), clip))
                        .collect(),
                },
                Err(error) => Results::Unavailable {
                    message: format!("Couldn't read your clips: {error}"),
                },
            }
        }
        FunctionResult::ConvexError(error) => match error.data.export().get("code") {
            Some(Json::String(code)) if code == "unauthenticated" => Results::SignedOut,
            Some(Json::String(code)) if code == "forbidden" => Results::NoAccess,
            _ => Results::Unavailable {
                message: error.message,
            },
        },
        FunctionResult::ErrorMessage(message) => Results::Unavailable { message },
    }
}

/// Convex numbers are all floats, so whole ones are made integers for the fields that are.
fn integers(value: Json) -> Json {
    match value {
        Json::Number(number) => match number.as_f64() {
            Some(float) if float.fract() == 0.0 && float.abs() < 9_007_199_254_740_992.0 => {
                Json::from(float as i64)
            }
            _ => Json::Number(number),
        },
        Json::Array(values) => Json::Array(values.into_iter().map(integers).collect()),
        Json::Object(map) => Json::Object(map.into_iter().map(|(k, v)| (k, integers(v))).collect()),
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn convex(json: Json) -> convex::Value {
        convex::Value::try_from(json).unwrap()
    }

    #[test]
    fn reads_clips_with_float_numbers() {
        let results = read(FunctionResult::Value(convex(serde_json::json!([{
            "clipId": "k17abc",
            "durationSec": 120.0,
            "pipeline": {
                "stage": "ready", "clipJobId": "j1", "runId": "r1",
                "cuts": [{
                    "index": 0.0, "startSec": 1.0, "endSec": 9.5, "title": "Ace",
                    "category": "clutch", "confidence": 0.9,
                    "bucket": "clipper", "key": "cuts/k17abc/r1/0.mp4", "sizeBytes": 1024.0
                }],
                "updatedAt": "2026-12-06T01:02:03.000Z"
            }
        }]))));
        let Results::Live { clips } = results else {
            panic!("not live")
        };
        let cut = &clips["k17abc"].pipeline.as_ref().unwrap().cuts[0];
        assert_eq!((cut.index, cut.start_sec), (0, 1.0));
    }

    #[test]
    fn tells_signed_out_from_no_access() {
        let error = |code: &str| {
            FunctionResult::ConvexError(convex::ConvexError {
                message: "nope".into(),
                data: convex(serde_json::json!({ "code": code })),
            })
        };
        assert!(matches!(read(error("unauthenticated")), Results::SignedOut));
        assert!(matches!(read(error("forbidden")), Results::NoAccess));
        assert!(matches!(read(error("other")), Results::Unavailable { .. }));
    }
}
