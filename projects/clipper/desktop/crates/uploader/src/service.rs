//! clipper-service's clip routes (`/api/clips`), with the bodies from clipper-contracts.

use std::time::Duration;

use clipper_contracts::{
    ClipStatus, CompletedProxy, CreateClip, CreatedClip, ErrorBody, ProcessedClip, ProxySpec,
    SignParts, SignProxy, SignThumbnail, SignedParts, SignedProxy, SignedThumbnail, UploadParts,
};
use reqwest::header::CONTENT_LENGTH;
use reqwest::{Method, StatusCode};
use serde::Serialize;
use serde::de::DeserializeOwned;

#[derive(Debug, Clone)]
pub enum ServiceError {
    /// Couldn't reach it, or it failed on its side (5xx): worth trying again later.
    Unreachable(String),
    /// It didn't take the session (401), or the account has no clipper access (403).
    Unauthorized { status: u16, message: String },
    /// It said no to this clip (any other 4xx).
    Rejected { status: u16, body: ErrorBody },
}

impl std::fmt::Display for ServiceError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unreachable(message) => write!(f, "Couldn't reach clipper-service: {message}"),
            Self::Unauthorized { message, .. } => f.write_str(message),
            Self::Rejected { body, .. } => f.write_str(&body.message),
        }
    }
}

/// The parts S3 doesn't have yet, from `complete`'s 409.
pub fn missing_parts(body: &ErrorBody) -> &[i64] {
    body.data
        .as_ref()
        .map_or(&[], |data| data.missing_parts.as_slice())
}

#[derive(Clone)]
pub struct Service {
    http: reqwest::Client,
    base: String,
}

impl Service {
    /// `url` is the service's origin, like `http://localhost:3008`.
    pub fn new(url: &str) -> Self {
        Self {
            http: reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(10))
                .build()
                .expect("an HTTP client"),
            base: format!("{}/api/clips", url.trim_end_matches('/')),
        }
    }

    pub async fn create(
        &self,
        token: &str,
        clip: &CreateClip,
    ) -> Result<CreatedClip, ServiceError> {
        self.call(Method::POST, "", token, Some(clip)).await
    }

    /// The parts uploaded so far. 409 if no upload is going (create the clip again to start one).
    pub async fn parts(&self, token: &str, clip_id: &str) -> Result<UploadParts, ServiceError> {
        self.call::<(), _>(Method::GET, &format!("/{clip_id}/parts"), token, None)
            .await
    }

    pub async fn sign_parts(
        &self,
        token: &str,
        clip_id: &str,
        parts: &SignParts,
    ) -> Result<SignedParts, ServiceError> {
        self.call(
            Method::POST,
            &format!("/{clip_id}/parts"),
            token,
            Some(parts),
        )
        .await
    }

    /// A URL to PUT a JPEG frame of the original to. Completing the upload records it.
    pub async fn sign_thumbnail(
        &self,
        token: &str,
        clip_id: &str,
        thumbnail: &SignThumbnail,
    ) -> Result<SignedThumbnail, ServiceError> {
        self.call(
            Method::POST,
            &format!("/{clip_id}/thumbnail"),
            token,
            Some(thumbnail),
        )
        .await
    }

    /// How to make the clip's proxy for Gemini. 422 if it's too long for one.
    pub async fn proxy_spec(&self, token: &str, clip_id: &str) -> Result<ProxySpec, ServiceError> {
        self.call::<(), _>(Method::GET, &format!("/{clip_id}/proxy"), token, None)
            .await
    }

    /// A URL to PUT the clip's proxy to. 422 if the service won't take one now: it already has
    /// one, it makes its own, or the spec's version isn't its current one.
    pub async fn sign_proxy(
        &self,
        token: &str,
        clip_id: &str,
        proxy: &SignProxy,
    ) -> Result<SignedProxy, ServiceError> {
        self.call(
            Method::POST,
            &format!("/{clip_id}/proxy"),
            token,
            Some(proxy),
        )
        .await
    }

    /// Has the service check the uploaded proxy and, if it passes and AI clips are on, start
    /// analyzing it. 422 (saying why) if it's refused; the service then makes its own.
    pub async fn complete_proxy(
        &self,
        token: &str,
        clip_id: &str,
    ) -> Result<CompletedProxy, ServiceError> {
        self.call::<(), _>(
            Method::POST,
            &format!("/{clip_id}/proxy/complete"),
            token,
            None,
        )
        .await
    }

    /// 409 with `missing_parts` if some aren't uploaded; 422 if they don't add up to the clip's
    /// checksum, in which case the upload is discarded.
    pub async fn complete(&self, token: &str, clip_id: &str) -> Result<CreatedClip, ServiceError> {
        self.call::<(), _>(Method::POST, &format!("/{clip_id}/complete"), token, None)
            .await
    }

    pub async fn process(&self, token: &str, clip_id: &str) -> Result<ProcessedClip, ServiceError> {
        self.call::<(), _>(Method::POST, &format!("/{clip_id}/process"), token, None)
            .await
    }

    /// The signed-in user's latest clips, newest first, each with where it is in the pipeline.
    pub async fn recent(&self, token: &str, limit: u32) -> Result<Vec<ClipStatus>, ServiceError> {
        self.call::<(), _>(Method::GET, &format!("/recent?limit={limit}"), token, None)
            .await
    }

    /// PUTs one part to a URL from `sign_parts` (or a thumbnail to one from `sign_thumbnail`),
    /// with the headers it came with.
    pub async fn put_part(
        &self,
        url: &str,
        headers: &std::collections::HashMap<String, String>,
        bytes: Vec<u8>,
    ) -> Result<(), ServiceError> {
        let mut request = self
            .http
            .put(url)
            .timeout(Duration::from_secs(300))
            .body(bytes);
        for (name, value) in headers {
            request = request.header(name, value);
        }
        let response = request.send().await.map_err(unreachable)?;
        let status = response.status();
        if status.is_success() {
            return Ok(());
        }
        let text = response.text().await.unwrap_or_default();
        let message = format!("Storage said {status}: {}", s3_error(&text));
        if status.is_server_error() {
            Err(ServiceError::Unreachable(message))
        } else {
            // A URL that ran out is worth signing again, so the caller retries this too.
            Err(ServiceError::Rejected {
                status: status.as_u16(),
                body: ErrorBody {
                    message,
                    data: None,
                },
            })
        }
    }

    async fn call<B: Serialize, T: DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        token: &str,
        body: Option<&B>,
    ) -> Result<T, ServiceError> {
        let empty_post = body.is_none() && method == Method::POST;
        let mut request = self
            .http
            .request(method, format!("{}{path}", self.base))
            .bearer_auth(token)
            .timeout(Duration::from_secs(60));
        if let Some(body) = body {
            request = request.json(body);
        } else if empty_post {
            // Without a length, a proxy on the way may forward the empty body chunked, and
            // clipper-service then answers 415 for a body with no Content-Type.
            request = request.header(CONTENT_LENGTH, 0);
        }
        let response = request.send().await.map_err(unreachable)?;
        let status = response.status();
        let text = response.text().await.map_err(unreachable)?;
        if status.is_success() {
            return serde_json::from_str(&text).map_err(|error| {
                ServiceError::Unreachable(format!(
                    "clipper-service sent something unexpected: {error}"
                ))
            });
        }
        let body = serde_json::from_str::<ErrorBody>(&text).unwrap_or_else(|_| ErrorBody {
            message: format!("clipper-service said {status}"),
            data: None,
        });
        Err(match status {
            StatusCode::UNAUTHORIZED => ServiceError::Unauthorized {
                status: 401,
                message: "clipper-service didn't accept your session. Try signing in again.".into(),
            },
            StatusCode::FORBIDDEN => ServiceError::Unauthorized {
                status: 403,
                message: "This account doesn't have access to Clipper.".into(),
            },
            status if status.is_client_error() => ServiceError::Rejected {
                status: status.as_u16(),
                body,
            },
            _ => ServiceError::Unreachable(body.message),
        })
    }
}

fn unreachable(error: reqwest::Error) -> ServiceError {
    ServiceError::Unreachable(error.to_string())
}

/// S3's `<Code>` from an XML error, or the start of whatever it sent.
fn s3_error(text: &str) -> String {
    let code = text
        .split_once("<Code>")
        .and_then(|(_, rest)| rest.split_once("</Code>"));
    match code {
        Some((code, _)) => code.to_string(),
        None => text.chars().take(200).collect(),
    }
}
