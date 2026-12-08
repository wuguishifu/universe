//! Lets the UI call clipper-service as the signed-in user without holding their token. The UI
//! hands a request to `send_service_request`, and Rust adds the session's JWT and sends it on. Only
//! clipper-service's `/api` routes can be reached this way, and redirects aren't followed, so the
//! token goes nowhere else.

use std::time::Duration;

use reqwest::header::{CONTENT_LENGTH, HeaderMap, HeaderName, HeaderValue};
use reqwest::{Method, Url, redirect};
use serde::{Deserialize, Serialize};

use crate::account::Account;
use crate::clips::service_url;

/// Headers the UI can't set: Rust sets the session's, and reqwest works out the rest.
const REFUSED_HEADERS: [&str; 7] = [
    "authorization",
    "proxy-authorization",
    "cookie",
    "host",
    "content-length",
    "connection",
    "transfer-encoding",
];

/// A request from the UI. Mirrored by `ServiceRequest` in src/modules/tauri/lib/commands.ts.
#[derive(Deserialize)]
pub struct ServiceRequest {
    method: String,
    /// The path and query on clipper-service, like `/api/library?page=2`.
    path: String,
    #[serde(default)]
    headers: Vec<(String, String)>,
    /// Text only: the routes the UI calls take and give JSON.
    body: Option<String>,
}

/// What clipper-service answered, whatever the status. Mirrored by `ServiceResponse` in
/// src/modules/tauri/lib/commands.ts.
#[derive(Serialize)]
pub struct ServiceResponse {
    status: u16,
    headers: Vec<(String, String)>,
    body: String,
}

pub struct ServiceProxy {
    http: reqwest::Client,
    /// clipper-service's URL, without a trailing slash. None when the build doesn't know it.
    base: Option<Url>,
}

impl ServiceProxy {
    pub fn new() -> Self {
        let base = service_url().and_then(|url| match Url::parse(url.trim_end_matches('/')) {
            Ok(base) => Some(base),
            Err(error) => {
                tracing::error!(%url, %error, "CLIPPER_SERVICE_URL isn't a URL");
                None
            }
        });
        Self {
            http: reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(60))
                // A redirect goes back to the UI, so the token is only ever sent to clipper-service.
                .redirect(redirect::Policy::none())
                .build()
                .expect("an HTTP client"),
            base,
        }
    }

    /// Sends `request` as the signed-in user, or anonymously when signed out (for the routes
    /// anyone can call). Errs only when it couldn't be sent or answered, like `fetch` rejects.
    pub async fn send(
        &self,
        account: &Account,
        request: ServiceRequest,
    ) -> Result<ServiceResponse, String> {
        let base = self
            .base
            .as_ref()
            .ok_or("This build of Clipper doesn't know where Clipper's server is.")?;
        let url = target(base, &request.path)?;
        let method = Method::from_bytes(request.method.to_ascii_uppercase().as_bytes())
            .map_err(|_| format!("{:?} isn't an HTTP method", request.method))?;
        let headers = forwarded(&request.headers)?;
        let token = account.token().await?;

        let mut outgoing = self.http.request(method.clone(), url).headers(headers);
        if let Some(token) = token {
            outgoing = outgoing.bearer_auth(token);
        }
        match request.body {
            Some(body) => outgoing = outgoing.body(body),
            // Without a length, a proxy on the way may forward an empty body chunked, and
            // clipper-service then answers 415 for a body with no Content-Type.
            None if method != Method::GET && method != Method::HEAD => {
                outgoing = outgoing.header(CONTENT_LENGTH, 0);
            }
            None => {}
        }

        let response = outgoing.send().await.map_err(|error| {
            tracing::warn!(%error, %method, path = %request.path, "couldn't reach clipper-service");
            "Couldn't reach Clipper's server. Check your connection and try again.".to_owned()
        })?;
        let status = response.status().as_u16();
        let headers = response
            .headers()
            .iter()
            .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.to_owned())))
            .collect();
        let body = response
            .text()
            .await
            .map_err(|error| format!("Clipper's server stopped answering: {error}"))?;
        tracing::debug!(%method, path = %request.path, status, "clipper-service");
        Ok(ServiceResponse {
            status,
            headers,
            body,
        })
    }
}

/// Where `path` is on clipper-service, refusing anything that isn't one of its `/api` routes.
/// Checked after the URL's parsed, so `..` can't climb out and `//host` can't go elsewhere.
fn target(base: &Url, path: &str) -> Result<Url, String> {
    let refused = || format!("{path:?} isn't a clipper-service API route");
    if !path.starts_with('/') {
        return Err(refused());
    }
    let url = Url::parse(&format!("{}{path}", base.as_str().trim_end_matches('/')))
        .map_err(|_| refused())?;
    let api = format!("{}/api/", base.path().trim_end_matches('/'));
    if url.origin() != base.origin() || !url.path().starts_with(&api) {
        return Err(refused());
    }
    Ok(url)
}

/// The UI's headers, without the ones it can't set.
fn forwarded(headers: &[(String, String)]) -> Result<HeaderMap, String> {
    let mut map = HeaderMap::new();
    for (name, value) in headers {
        let name = HeaderName::from_bytes(name.as_bytes())
            .map_err(|_| format!("{name:?} isn't a header name"))?;
        if REFUSED_HEADERS.contains(&name.as_str()) {
            continue;
        }
        let value =
            HeaderValue::from_str(value).map_err(|_| format!("{name}'s value isn't allowed"))?;
        map.append(name, value);
    }
    Ok(map)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base(url: &str) -> Url {
        Url::parse(url).unwrap()
    }

    #[test]
    fn goes_to_api_routes() {
        let url = target(&base("https://clipper.example.com"), "/api/library?page=2").unwrap();
        assert_eq!(
            url.as_str(),
            "https://clipper.example.com/api/library?page=2"
        );
    }

    #[test]
    fn keeps_the_base_urls_path() {
        let url = target(&base("http://localhost:3008/clipper"), "/api/library").unwrap();
        assert_eq!(url.as_str(), "http://localhost:3008/clipper/api/library");
        assert!(target(&base("http://localhost:3008/clipper"), "/../api/library").is_err());
    }

    #[test]
    fn goes_nowhere_else() {
        let service = base("https://clipper.example.com");
        for path in [
            "https://elsewhere.example.com/api/library",
            "//elsewhere.example.com/api/library",
            "@elsewhere.example.com/api/library",
            "/api/../health",
            "/api/%2e%2e/health",
            "/health",
            "/apix",
            "api/library",
        ] {
            assert!(target(&service, path).is_err(), "{path} was let through");
        }
    }

    #[test]
    fn leaves_out_headers_the_ui_cant_set() {
        let headers = forwarded(&[
            ("Content-Type".into(), "application/json".into()),
            ("Authorization".into(), "Bearer someone-else".into()),
            ("Cookie".into(), "a=b".into()),
        ])
        .unwrap();
        assert_eq!(headers.len(), 1);
        assert_eq!(headers["content-type"], "application/json");
    }
}
