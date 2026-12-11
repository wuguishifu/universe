//! **Sign in with web**: signing in on clipper-web, where someone may already be signed in, and
//! coming back with a one-time code (platform/convex/app/convex/access/desktopSignIn.ts).
//!
//! 1. `start` makes a random verifier, keeps it here, and opens clipper-web's `/desktop-sign-in`
//!    with its SHA-256 (the challenge) and this build's link scheme: `clipper`, or `clipper-dev`
//!    for a dev build (`crate::variant::link_scheme`).
//! 2. The page's **Open in Clipper** opens `<scheme>://sign-in?code=…`, which Windows hands to
//!    Clipper (registered by the installer, or by `register` in a debug build). A second launch
//!    with the link passes it to the running Clipper (single-instance's `deep-link` feature).
//! 3. `open_urls` signs in with the code and the verifier. Only the Clipper that started the
//!    sign-in has the verifier, so a link from anywhere else does nothing.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, Url};

use crate::account::{Account, StepResult};

const SIGN_IN_HOST: &str = "sign-in";
/// Sent with a message when a sign-in from the browser fails, for Settings → Account to show.
pub const FAILED_EVENT: &str = "web-sign-in-failed";
/// How long a sign-in that was started waits for the link back. The code itself lasts less.
const PENDING_TTL: Duration = Duration::from_secs(30 * 60);

struct Pending {
    verifier: String,
    started: Instant,
}

/// The sign-in under way, if one is: only the latest, so starting again drops an earlier one.
#[derive(Default)]
pub struct WebSignIn {
    pending: Mutex<Option<Pending>>,
}

impl WebSignIn {
    /// The page on clipper-web (`web_url`) to sign in at, after keeping a new verifier for it. The
    /// page links back with `scheme`.
    pub fn start(&self, web_url: &str, scheme: &str) -> Result<String, String> {
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).map_err(|e| format!("couldn't start signing in: {e}"))?;
        let verifier = URL_SAFE_NO_PAD.encode(bytes);
        let url = format!(
            "{web_url}/desktop-sign-in?challenge={}&scheme={scheme}",
            challenge(&verifier)
        );
        *self.pending.lock().unwrap() = Some(Pending {
            verifier,
            started: Instant::now(),
        });
        Ok(url)
    }

    /// The verifier, once: a link is only good for the sign-in it was made for.
    fn take(&self) -> Option<String> {
        let pending = self.pending.lock().unwrap().take()?;
        (pending.started.elapsed() < PENDING_TTL).then_some(pending.verifier)
    }
}

/// The base64url SHA-256 of `verifier`, which the web app ties its code to.
fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// The code in a `<scheme>://sign-in?code=…` link, or None for any other link.
fn sign_in_code(url: &Url, scheme: &str) -> Option<String> {
    if url.scheme() != scheme || url.host_str() != Some(SIGN_IN_HOST) {
        return None;
    }
    url.query_pairs()
        .find(|(key, _)| key == "code")
        .map(|(_, code)| code.into_owned())
        .filter(|code| !code.is_empty())
}

/// Lets Windows open this build's links (`clipper-dev://` with tauri.dev.conf.json). The installer registers the installed
/// Clipper, so this is only for `tauri dev`.
pub fn register(app: &AppHandle) {
    #[cfg(debug_assertions)]
    {
        use tauri_plugin_deep_link::DeepLinkExt;
        if let Err(error) = app.deep_link().register_all() {
            tracing::warn!(%error, "couldn't register Clipper's links");
        }
    }
    #[cfg(not(debug_assertions))]
    let _ = app;
}

/// Links Windows opened Clipper with while it was running.
pub fn open_urls(app: &AppHandle, urls: Vec<Url>) {
    let scheme = crate::variant::link_scheme(app.config());
    for url in urls {
        let Some(code) = sign_in_code(&url, &scheme) else {
            tracing::debug!(%url, "ignoring a link Clipper doesn't know");
            continue;
        };
        crate::tray::show_main(app);
        let Some(verifier) = app.state::<WebSignIn>().take() else {
            failed(
                app,
                "That sign-in link wasn't started from this Clipper, or it's too old. Choose Sign in with web again.".into(),
            );
            continue;
        };
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let result = app
                .state::<Account>()
                .sign_in_with_code(&code, &verifier)
                .await;
            match crate::signed_in(&app, result) {
                Ok(StepResult::SignedIn) => tracing::info!("signed in from the browser"),
                Ok(StepResult::CodeSent) => {}
                Err(message) => failed(&app, message),
            }
        });
    }
}

fn failed(app: &AppHandle, message: String) {
    tracing::warn!(%message, "signing in from the browser failed");
    if let Err(error) = app.emit(FAILED_EVENT, message) {
        tracing::warn!(%error, "couldn't tell the UI signing in failed");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn makes_the_challenge_as_pkce_does() {
        // RFC 7636, appendix B.
        assert_eq!(
            challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn reads_the_code_from_a_sign_in_link() {
        let url = Url::parse("clipper://sign-in?code=abc123").unwrap();
        assert_eq!(sign_in_code(&url, "clipper").as_deref(), Some("abc123"));
        let url = Url::parse("clipper-dev://sign-in?code=abc123").unwrap();
        assert_eq!(sign_in_code(&url, "clipper-dev").as_deref(), Some("abc123"));
    }

    #[test]
    fn ignores_other_links() {
        for link in [
            "clipper://something-else?code=abc123",
            "https://sign-in?code=abc123",
            "clipper://sign-in",
            "clipper://sign-in?code=",
            // Another build's link.
            "clipper-dev://sign-in?code=abc123",
        ] {
            assert_eq!(
                sign_in_code(&Url::parse(link).unwrap(), "clipper"),
                None,
                "{link}"
            );
        }
    }

    #[test]
    fn a_verifier_is_only_good_once() {
        let sign_in = WebSignIn::default();
        let url = sign_in.start("https://example.com", "clipper-dev").unwrap();
        let url = Url::parse(&url).unwrap();
        assert_eq!(url.path(), "/desktop-sign-in");
        let query: std::collections::HashMap<_, _> = url.query_pairs().collect();
        assert_eq!(query["challenge"].len(), 43);
        assert_eq!(query["scheme"], "clipper-dev");
        assert!(sign_in.take().is_some());
        assert!(sign_in.take().is_none());
    }
}
