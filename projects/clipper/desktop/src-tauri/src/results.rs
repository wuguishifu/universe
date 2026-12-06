//! What clipper-service has made of the clips sent from here, live: a Convex subscription to
//! `clipper/mine:recent` (the signed-in user's latest clips and where each is in the pipeline),
//! as the user, over the Convex client's websocket. The UI matches them to the local clips by ID.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};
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
            if let Err(message) = follow(&app, &state, &url, &mut failures).await {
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

/// What `fetch_token` last handed Convex, shared with it.
#[derive(Default)]
struct Session {
    token: Option<String>,
    /// Why the last refresh failed. The earlier token is handed over again meanwhile, but it may
    /// have expired, so an `unauthenticated` from Convex then means this, not a sign-out.
    error: Option<String>,
}

type Sent = Arc<Mutex<Session>>;

fn lock(sent: &Sent) -> std::sync::MutexGuard<'_, Session> {
    sent.lock().unwrap_or_else(|e| e.into_inner())
}

/// One client and subscription, until something ends it. The client reconnects on its own, and
/// asks `fetch_token` for the session each time. `failures` starts over once results arrive.
async fn follow(
    app: &AppHandle,
    state: &ResultsState,
    url: &str,
    failures: &mut u32,
) -> Result<(), String> {
    let mut client: ConvexClient = ConvexClientBuilder::new(url)
        .with_client_id("clipper-desktop")
        .build()
        .await
        .map_err(|error| format!("Couldn't connect to Convex: {error}"))?;
    let sent: Sent = Arc::default();
    client
        .set_auth_callback(Some(fetch_token(app.clone(), sent.clone())))
        .await;
    let mut results = client
        .subscribe(QUERY, BTreeMap::new())
        .await
        .map_err(|error| format!("Couldn't follow your clips: {error}"))?;

    // An interval rather than a sleep in the select, so results arriving don't keep putting it off.
    let mut token_check = tokio::time::interval(TOKEN_CHECK);
    loop {
        tokio::select! {
            result = results.next() => {
                let Some(result) = result else {
                    return Err("Convex stopped sending your clips".into());
                };
                *failures = 0;
                let results = match (read(result), lock(&sent).error.clone()) {
                    // Convex has no session because refreshing it failed, not because of a
                    // sign-out (say, the app started offline).
                    (Results::SignedOut, Some(error)) => Results::Unavailable {
                        message: format!("Couldn't refresh your session: {error}"),
                    },
                    (results, _) => results,
                };
                state.set(app, results);
            }
            // Signed in or out: hand Convex the new session.
            () = state.wake.notified() => {
                client.set_auth_callback(Some(fetch_token(app.clone(), sent.clone()))).await;
            }
            // Account refreshed the token: hand Convex the new one before the old one expires.
            // A refresh that failed (the network) changes nothing.
            _ = token_check.tick() => {
                if let Ok(token) = app.state::<Account>().token().await
                    && (token != lock(&sent).token || lock(&sent).error.is_some())
                {
                    client.set_auth_callback(Some(fetch_token(app.clone(), sent.clone()))).await;
                }
            }
        }
    }
}

/// The session's token for Convex, or none when signed out. If refreshing it fails (the network,
/// not a sign-out), the last one is handed over again rather than signing Convex out; if that's
/// expired, Convex says so and the client reconnects, asking again.
fn fetch_token(app: AppHandle, sent: Sent) -> convex::AuthTokenFetcher {
    Box::new(move |_force_refresh| {
        let app = app.clone();
        let sent = sent.clone();
        Box::pin(async move {
            let token = match app.state::<Account>().token().await {
                Ok(token) => {
                    *lock(&sent) = Session {
                        token: token.clone(),
                        error: None,
                    };
                    token
                }
                Err(message) => {
                    tracing::warn!(message, "couldn't refresh the session for Convex");
                    let mut sent = lock(&sent);
                    sent.error = Some(message);
                    sent.token.clone()
                }
            };
            Ok(token.map_or(AuthenticationToken::None, AuthenticationToken::User))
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
                    "cutId": "c1", "index": 0.0, "startSec": 1.0, "endSec": 9.5, "title": "Ace",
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
