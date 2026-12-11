//! Signing in as the dev user, so Clipper Dev can be tried (by Claude, say) without anyone typing
//! a password. Debug builds only (lib.rs leaves the module out of release builds), and only as
//! Clipper Dev (`Variant::Dev`), so it never touches an installed Clipper's session.
//!
//! The account is read when it's needed, never when Clipper's built, so no build has it in it:
//! from the environment, else from the project's .env.local, which `nx setup environment` writes
//! from Infisical's dev environment.

use std::collections::HashMap;

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::account::{self, Account, AccountStatus, StepResult};
use crate::results::ResultsState;
use crate::variant::Variant;

const EMAIL: &str = "CLIPPER_DEV_EMAIL";
const PASSWORD: &str = "CLIPPER_DEV_PASSWORD";
const AUTO_SIGN_IN: &str = "CLIPPER_DEV_AUTO_SIGN_IN";

/// The .env.local next to src-tauri, found from where the crate is on this PC.
const ENV_FILE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../.env.local");

/// The dev user and whether to sign in as them at startup.
struct DevAccount {
    email: Option<String>,
    password: Option<String>,
    auto_sign_in: bool,
}

impl DevAccount {
    fn read() -> Self {
        let file = std::fs::read_to_string(ENV_FILE)
            .map(|contents| parse_env(&contents))
            .unwrap_or_default();
        // An empty value counts as unset, so one set empty in the environment falls back to the file.
        let get = |name: &str| {
            std::env::var(name)
                .ok()
                .filter(|value| !value.is_empty())
                .or_else(|| file.get(name).cloned())
                .filter(|value| !value.is_empty())
        };
        Self {
            email: get(EMAIL),
            password: get(PASSWORD),
            auto_sign_in: get(AUTO_SIGN_IN).as_deref() == Some("1"),
        }
    }

    fn credentials(&self) -> Option<(&str, &str)> {
        Some((self.email.as_deref()?, self.password.as_deref()?))
    }
}

/// Reads `KEY=value` lines, with or without quotes around the value.
fn parse_env(contents: &str) -> HashMap<String, String> {
    contents
        .lines()
        .map(str::trim)
        .filter(|line| !line.starts_with('#'))
        .filter_map(|line| line.split_once('='))
        .map(|(key, value)| (key.trim().to_owned(), unquote(value.trim()).to_owned()))
        .collect()
}

fn unquote(value: &str) -> &str {
    for quote in ['"', '\''] {
        if let Some(inner) = value
            .strip_prefix(quote)
            .and_then(|rest| rest.strip_suffix(quote))
        {
            return inner;
        }
    }
    value
}

fn require_dev(app: &AppHandle) -> Result<(), String> {
    match Variant::of(app.config()) {
        Variant::Dev => Ok(()),
        Variant::Release => {
            Err("Only Clipper Dev (`nx dev clipper-desktop`) signs in as the dev user".into())
        }
    }
}

/// What the Dev screen shows. Never the password. Mirrored by `DevInfo` in
/// src/modules/tauri/lib/commands.ts.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevInfo {
    /// Whether both the dev user's email and password are set.
    configured: bool,
    email: Option<String>,
    auto_sign_in: bool,
    convex_url: Option<String>,
    account: AccountStatus,
}

#[tauri::command]
pub async fn dev_info(
    app: AppHandle,
    account: tauri::State<'_, Account>,
) -> Result<DevInfo, String> {
    require_dev(&app)?;
    let dev = DevAccount::read();
    Ok(DevInfo {
        configured: dev.credentials().is_some(),
        email: dev.email,
        auto_sign_in: dev.auto_sign_in,
        convex_url: account::convex_url(),
        account: account.status().await,
    })
}

/// Signs in as the dev user with their password, the same as the Account settings' sign-in.
#[tauri::command]
pub async fn dev_sign_in(
    app: AppHandle,
    account: tauri::State<'_, Account>,
) -> Result<StepResult, String> {
    require_dev(&app)?;
    sign_in(&app, &account).await
}

#[tauri::command]
pub async fn dev_sign_out(
    app: AppHandle,
    account: tauri::State<'_, Account>,
    results: tauri::State<'_, ResultsState>,
) -> Result<(), String> {
    require_dev(&app)?;
    account.sign_out().await;
    results.refresh();
    Ok(())
}

async fn sign_in(app: &AppHandle, account: &Account) -> Result<StepResult, String> {
    let dev = DevAccount::read();
    let (email, password) = dev
        .credentials()
        .ok_or_else(|| format!("{EMAIL} and {PASSWORD} aren't set (run `nx setup environment`)"))?;
    crate::signed_in(app, account.sign_in(email, password).await)
}

/// At startup, as Clipper Dev with `CLIPPER_DEV_AUTO_SIGN_IN=1`: signs in as the dev user unless a
/// session's saved, which is left as it is.
pub fn auto_sign_in(app: &AppHandle) {
    if require_dev(app).is_err() || !DevAccount::read().auto_sign_in {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let account = app.state::<Account>();
        if account.has_saved_session().await {
            tracing::info!("dev auto sign-in: a session's saved, so it's kept");
            return;
        }
        match sign_in(&app, &account).await {
            Ok(_) => {
                tracing::info!(email = ?DevAccount::read().email, "dev auto sign-in: signed in as the dev user")
            }
            Err(error) => {
                tracing::warn!(%error, "dev auto sign-in: couldn't sign in as the dev user")
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_env_lines_with_or_without_quotes() {
        let env = parse_env(
            "# a comment\nA=plain\nB='single = quoted'\nC=\"double\"\n  D = spaced  \nnot a line\n",
        );
        assert_eq!(env["A"], "plain");
        assert_eq!(env["B"], "single = quoted");
        assert_eq!(env["C"], "double");
        assert_eq!(env["D"], "spaced");
        assert_eq!(env.len(), 4);
    }
}
