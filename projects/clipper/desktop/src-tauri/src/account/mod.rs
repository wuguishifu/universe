//! Signing in to Clipper, with Convex Auth on the shared Convex deployment: the same accounts and
//! invite-only rules as the web apps (platform/convex/app/convex/auth.ts), and a `clipper` grant
//! to use it. Rust owns the session so the UI never holds a token: the JWT (an hour) stays in
//! memory, and the refresh token (which Convex Auth swaps for a new one on every refresh) in
//! Windows Credential Manager, apart for each build (`crate::variant::credential_target`).

mod convex;
mod credentials;

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::async_runtime::Mutex;
use tauri::{AppHandle, Emitter};

use convex::{CallError, ConvexHttp};

/// Sent with no payload whenever someone signs in or the session ends (signed out here or
/// elsewhere, or expired), so the UI drops what it loaded as the last account.
pub const CHANGED_EVENT: &str = "account-changed";

/// A JWT this close to expiring is refreshed before it's used.
const REFRESH_MARGIN: Duration = Duration::from_secs(60);

/// The deployment to sign in with: `CLIPPER_CONVEX_URL` when Clipper runs, else when it was
/// built (build.rs reads it from the project's .env.local).
pub fn convex_url() -> Option<String> {
    std::env::var("CLIPPER_CONVEX_URL")
        .ok()
        .or_else(|| option_env!("CLIPPER_CONVEX_URL").map(str::to_owned))
        .filter(|url| !url.is_empty())
}

/// What the UI shows about the account. Mirrored by `AccountStatus` in
/// src/modules/tauri/lib/commands.ts.
#[derive(Serialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AccountStatus {
    /// Built without a Convex URL, so there's nothing to sign in to.
    Unconfigured,
    SignedOut,
    SignedIn {
        email: String,
        /// Whether the account has a `clipper` grant.
        has_access: bool,
    },
    /// Signed in, but Convex couldn't be reached to say more.
    Unreachable {
        message: String,
    },
}

/// How a sign-in step ended. Mirrored by `SignInResult` in src/modules/tauri/lib/commands.ts.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub enum StepResult {
    SignedIn,
    /// A code was emailed: to verify the address, or to reset the password.
    CodeSent,
}

/// Which step of signing in failed, for its message.
#[derive(Clone, Copy)]
enum Flow {
    SignIn,
    SignUp,
    Verify,
    Forgot,
    Reset,
    /// With a code from the web app (`sign_in_with_code`).
    Web,
}

#[derive(Deserialize)]
struct Tokens {
    token: String,
    #[serde(rename = "refreshToken")]
    refresh_token: String,
}

/// What `auth:signIn` returns: tokens when signed in, `started` when a code was emailed.
#[derive(Deserialize)]
struct SignInAnswer {
    #[serde(default)]
    tokens: Option<Tokens>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ViewerStatus {
    status: String,
    email: Option<String>,
}

struct Jwt {
    token: String,
    expires_at: SystemTime,
}

#[derive(Default)]
struct Session {
    /// Whether the refresh token's been read from Credential Manager yet.
    loaded: bool,
    refresh_token: Option<String>,
    jwt: Option<Jwt>,
}

pub struct Account {
    app: AppHandle,
    convex: Option<ConvexHttp>,
    /// Where the refresh token is kept in Credential Manager.
    credential_target: String,
    session: Mutex<Session>,
}

impl Account {
    pub fn new(app: AppHandle) -> Self {
        let url = convex_url();
        tracing::info!(convex = ?url, "account");
        Self {
            credential_target: crate::variant::credential_target(app.config()),
            app,
            convex: url.as_deref().map(ConvexHttp::new),
            session: Mutex::new(Session::default()),
        }
    }

    fn changed(&self) {
        if let Err(error) = self.app.emit(CHANGED_EVENT, ()) {
            tracing::warn!(%error, "couldn't tell the UI the account changed");
        }
    }

    pub async fn status(&self) -> AccountStatus {
        let Some(convex) = &self.convex else {
            return AccountStatus::Unconfigured;
        };
        let token = match self.token().await {
            Ok(Some(token)) => token,
            Ok(None) => return AccountStatus::SignedOut,
            Err(message) => return AccountStatus::Unreachable { message },
        };
        let viewer = convex
            .query::<ViewerStatus>(
                "access/viewer:status",
                json!({ "app": "clipper" }),
                Some(&token),
            )
            .await;
        match viewer {
            Ok(viewer) if viewer.status == "signedOut" => {
                // The account's gone, or every grant was revoked.
                self.forget().await;
                AccountStatus::SignedOut
            }
            Ok(viewer) => AccountStatus::SignedIn {
                email: viewer.email.unwrap_or_default(),
                has_access: viewer.status == "ok",
            },
            Err(error) => AccountStatus::Unreachable {
                message: describe(&error),
            },
        }
    }

    /// A JWT for the signed-in user, refreshed if it's about to expire, or None when signed out.
    /// For calling Convex and clipper-service as them.
    pub async fn token(&self) -> Result<Option<String>, String> {
        let convex = self.convex.as_ref().ok_or("Clipper can't sign in")?;
        let mut session = self.session.lock().await;
        load(&mut session, &self.credential_target);
        if let Some(jwt) = &session.jwt
            && jwt.expires_at > SystemTime::now() + REFRESH_MARGIN
        {
            return Ok(Some(jwt.token.clone()));
        }
        let Some(refresh_token) = session.refresh_token.clone() else {
            return Ok(None);
        };
        let answer = convex
            .action::<SignInAnswer>(
                "auth:signIn",
                json!({ "refreshToken": refresh_token }),
                None,
            )
            .await;
        let answer = match answer {
            Ok(answer) => answer,
            // A saved token that isn't one at all (the only refresh Convex Auth throws for).
            Err(CallError::Function { message, .. })
                if message.contains("Can't parse refresh token") =>
            {
                clear(&mut session, &self.credential_target);
                self.changed();
                return Ok(None);
            }
            Err(error) => return Err(describe(&error)),
        };
        match answer.tokens {
            Some(tokens) => {
                let token = tokens.token.clone();
                keep(&mut session, &self.credential_target, tokens);
                Ok(Some(token))
            }
            // Convex Auth no longer takes it: signed out elsewhere, expired, or the account's gone.
            None => {
                clear(&mut session, &self.credential_target);
                self.changed();
                Ok(None)
            }
        }
    }

    pub async fn sign_in(&self, email: &str, password: &str) -> Result<StepResult, String> {
        let params = json!({ "flow": "signIn", "email": email, "password": password });
        self.step(Flow::SignIn, params).await
    }

    /// Checks the email can sign up first, so it can say why not (see `signUpStatus`).
    pub async fn sign_up(&self, email: &str, password: &str) -> Result<StepResult, String> {
        let convex = self.convex.as_ref().ok_or("Clipper can't sign in")?;
        let status: String = convex
            .query(
                "access/viewer:signUpStatus",
                json!({ "email": email }),
                None,
            )
            .await
            .map_err(|e| message_for(Flow::SignUp, &e))?;
        match status.as_str() {
            "notInvited" => return Err(NOT_INVITED.into()),
            "hasAccount" => return Err(HAS_ACCOUNT.into()),
            _ => {}
        }
        let params = json!({ "flow": "signUp", "email": email, "password": password });
        self.step(Flow::SignUp, params).await
    }

    pub async fn verify_email(&self, email: &str, code: &str) -> Result<StepResult, String> {
        let params = json!({ "flow": "email-verification", "email": email, "code": code });
        self.step(Flow::Verify, params).await
    }

    pub async fn request_password_reset(&self, email: &str) -> Result<StepResult, String> {
        self.step(Flow::Forgot, json!({ "flow": "reset", "email": email }))
            .await
    }

    pub async fn reset_password(
        &self,
        email: &str,
        code: &str,
        new_password: &str,
    ) -> Result<StepResult, String> {
        let params = json!({
            "flow": "reset-verification",
            "email": email,
            "code": code,
            "newPassword": new_password,
        });
        self.step(Flow::Reset, params).await
    }

    /// Signs in with a one-time code the web app made for this sign-in, and the verifier its
    /// challenge was made from (src/web_sign_in.rs). Convex Auth makes this PC a session of its own.
    pub async fn sign_in_with_code(
        &self,
        code: &str,
        verifier: &str,
    ) -> Result<StepResult, String> {
        let params = json!({ "code": code, "verifier": verifier });
        self.step_with("desktop", Flow::Web, params).await
    }

    /// Ends the session with Convex too, if it can, so the refresh token stops working.
    pub async fn sign_out(&self) {
        // A current JWT, refreshed if needed: after a restart there's only the refresh token.
        let token = match self.token().await {
            Ok(token) => token,
            Err(error) => {
                tracing::warn!(%error, "couldn't refresh the session to end it");
                None
            }
        };
        if let (Some(convex), Some(token)) = (&self.convex, token) {
            let ended: Result<Value, _> =
                convex.action("auth:signOut", json!({}), Some(&token)).await;
            if let Err(error) = ended {
                tracing::warn!(
                    error = describe(&error),
                    "couldn't end the session with Convex"
                );
            }
        }
        self.forget().await;
    }

    /// Whether a session's kept in Credential Manager (or signed in since), without checking it
    /// still works.
    #[cfg(debug_assertions)]
    pub async fn has_saved_session(&self) -> bool {
        let mut session = self.session.lock().await;
        load(&mut session, &self.credential_target);
        session.refresh_token.is_some()
    }

    async fn forget(&self) {
        clear(&mut *self.session.lock().await, &self.credential_target);
        self.changed();
    }

    /// One `auth:signIn` call with the password provider.
    async fn step(&self, flow: Flow, params: Value) -> Result<StepResult, String> {
        self.step_with("password", flow, params).await
    }

    async fn step_with(
        &self,
        provider: &str,
        flow: Flow,
        params: Value,
    ) -> Result<StepResult, String> {
        let convex = self.convex.as_ref().ok_or("Clipper can't sign in")?;
        let answer: SignInAnswer = convex
            .action(
                "auth:signIn",
                json!({ "provider": provider, "params": params }),
                None,
            )
            .await
            .map_err(|e| message_for(flow, &e))?;
        match (answer.tokens, flow) {
            (Some(tokens), _) => {
                let mut session = self.session.lock().await;
                session.loaded = true;
                keep(&mut session, &self.credential_target, tokens);
                drop(session);
                self.changed();
                Ok(StepResult::SignedIn)
            }
            // A code doesn't sign anyone in without tokens.
            (None, Flow::Verify | Flow::Reset) => Err(FALLBACK_CODE.into()),
            (None, Flow::Web) => Err(EXPIRED_LINK.into()),
            (None, _) => Ok(StepResult::CodeSent),
        }
    }
}

fn load(session: &mut Session, target: &str) {
    if session.loaded {
        return;
    }
    session.loaded = true;
    match credentials::load(target) {
        Ok(token) => session.refresh_token = token,
        Err(error) => tracing::warn!(%error, "couldn't read the saved session"),
    }
}

fn keep(session: &mut Session, target: &str, tokens: Tokens) {
    if let Err(error) = credentials::save(target, &tokens.refresh_token) {
        // Still signed in until Clipper closes.
        tracing::warn!(%error, "couldn't save the session");
    }
    session.jwt = Some(Jwt {
        expires_at: expiry(&tokens.token)
            .unwrap_or_else(|| SystemTime::now() + Duration::from_secs(5 * 60)),
        token: tokens.token,
    });
    session.refresh_token = Some(tokens.refresh_token);
}

fn clear(session: &mut Session, target: &str) {
    session.jwt = None;
    session.refresh_token = None;
    if let Err(error) = credentials::delete(target) {
        tracing::warn!(%error, "couldn't forget the session");
    }
}

/// When a JWT expires, from its `exp`. It isn't verified: Convex and clipper-service do that.
fn expiry(jwt: &str) -> Option<SystemTime> {
    let payload = jwt.split('.').nth(1)?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(payload.trim_end_matches('='))
        .ok()?;
    let claims: Value = serde_json::from_slice(&bytes).ok()?;
    let exp = claims.get("exp")?.as_u64()?;
    Some(UNIX_EPOCH + Duration::from_secs(exp))
}

const NOT_INVITED: &str =
    "That email hasn't been invited. Ask for an invite, or check the address for typos.";
const HAS_ACCOUNT: &str = "That email already has an account. Sign in instead.";
const FALLBACK_CODE: &str = "That code didn't work. Check it, or go back and get a new one.";
const EXPIRED_LINK: &str =
    "That sign-in link has expired or was already used. Choose Sign in with web again.";

/// What to tell someone a step failed with. Convex Auth's errors are mostly text, and production
/// Convex replaces the text with "[Request ID: …] Server Error", so the known ones are looked for
/// and the rest get the step's likely reason, with the request ID to find it in the Convex logs.
/// The same rules as @libs/web-auth's sign-in form.
fn message_for(flow: Flow, error: &CallError) -> String {
    let (message, code) = match error {
        CallError::Unreachable(_) => return describe(error),
        CallError::Function { message, code } => (message.as_str(), code.as_deref()),
    };
    let known = match code {
        Some("not_invited") => Some(NOT_INVITED),
        Some("no_access") => Some("This account isn't invited to anything anymore."),
        Some("invalid_sign_in_code") => Some(EXPIRED_LINK),
        _ if message.contains("already exists") => Some(HAS_ACCOUNT),
        _ if message.contains("TooManyFailedAttempts") => {
            Some("Too many attempts. Try again in a little while.")
        }
        _ if message.contains("Invalid password") => Some("Passwords need at least 8 characters."),
        _ => None,
    };
    if let Some(known) = known {
        return known.into();
    }
    let fallback = match flow {
        Flow::SignIn => "Couldn't sign in. Check your email and password.",
        Flow::SignUp => "Couldn't create your account.",
        Flow::Verify | Flow::Reset => FALLBACK_CODE,
        Flow::Forgot => "Couldn't send a code to that email.",
        Flow::Web => "Couldn't sign in from the browser.",
    };
    match request_id(message) {
        Some(id) => format!("{fallback} (Error ID: {id})"),
        None => fallback.into(),
    }
}

fn request_id(message: &str) -> Option<&str> {
    let start = message.find("Request ID: ")? + "Request ID: ".len();
    let id = &message[start..];
    let end = id
        .find(|c: char| !c.is_ascii_alphanumeric())
        .unwrap_or(id.len());
    (end > 0).then(|| &id[..end])
}

fn describe(error: &CallError) -> String {
    match error {
        CallError::Unreachable(detail) => {
            tracing::warn!(%detail, "couldn't reach Convex");
            "Couldn't reach Clipper's server. Check your connection and try again.".into()
        }
        CallError::Function { message, .. } => message.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn function_error(message: &str, code: Option<&str>) -> CallError {
        CallError::Function {
            message: message.into(),
            code: code.map(str::to_owned),
        }
    }

    #[test]
    fn reads_a_jwts_expiry() {
        let payload = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(r#"{"sub":"user|session","exp":1800000000}"#);
        let jwt = format!("header.{payload}.signature");
        assert_eq!(
            expiry(&jwt),
            Some(UNIX_EPOCH + Duration::from_secs(1_800_000_000))
        );
        assert_eq!(expiry("not a jwt"), None);
    }

    #[test]
    fn says_why_a_sign_up_was_refused() {
        let error = function_error("Uncaught ConvexError", Some("not_invited"));
        assert_eq!(message_for(Flow::SignUp, &error), NOT_INVITED);
    }

    #[test]
    fn falls_back_to_the_steps_reason_with_the_request_id() {
        let error = function_error("[Request ID: 3f9a2b] Server Error", None);
        assert_eq!(
            message_for(Flow::SignIn, &error),
            "Couldn't sign in. Check your email and password. (Error ID: 3f9a2b)"
        );
    }

    #[test]
    fn says_a_web_sign_in_link_is_used_up() {
        let error = function_error("Uncaught ConvexError", Some("invalid_sign_in_code"));
        assert_eq!(message_for(Flow::Web, &error), EXPIRED_LINK);
    }

    #[test]
    fn knows_a_short_password() {
        let error = function_error("Uncaught Error: Invalid password", None);
        assert_eq!(
            message_for(Flow::Reset, &error),
            "Passwords need at least 8 characters."
        );
    }
}
