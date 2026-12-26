//! One clip's upload: create it in clipper-service (which dedupes on checksum and size), upload
//! its Gemini proxy (so its analysis starts while the original uploads) and its thumbnail, PUT
//! whichever of the original's parts it doesn't have yet straight to storage, and complete it.
//! Stopping anywhere is fine: the next try asks the service which parts it has and goes on.
//! Processing it is up to the caller (`Service::process`).

use std::future::Future;
use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::time::Duration;

use clipper_contracts::{
    CreateClip, ProcessedClip, ProxySpec, SignParts, SignPartsPartsItem, SignProxy, SignThumbnail,
};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::task::JoinSet;

use crate::checksum::crc64nvme;
use crate::service::{Service, ServiceError, missing_parts};

/// Parts read, signed and PUT together, so at most this many parts' bytes are in memory.
const PARTS_AT_ONCE: usize = 3;
const PUT_ATTEMPTS: u32 = 4;

/// A fresh session token for clipper-service; None when signed out.
pub trait TokenSource: Sync {
    fn token(&self) -> impl Future<Output = Result<Option<String>, String>> + Send;
}

/// A saved clip, as the desktop app knows it.
#[derive(Debug, Clone)]
pub struct Clip {
    pub path: PathBuf,
    pub checksum_crc64nvme: String,
    pub size_bytes: u64,
    pub duration_sec: f64,
    pub game: Option<String>,
    /// Local time with no offset, like `2026-12-05T21:04:11`.
    pub recorded_at: Option<String>,
}

/// Makes what's uploaded with a clip from its file. A clip uploads fine without either: the
/// service makes its own proxy, and lists the original without a thumbnail.
pub trait ClipMedia: Sync {
    /// The clip's proxy for Gemini, made to `spec`, and its thumbnail from the same decode.
    fn proxy(&self, spec: &ProxySpec) -> impl Future<Output = Result<MadeProxy, String>> + Send;
    /// A JPEG frame of it, which the service lists the original by, when there's no proxy made
    /// to take it from.
    fn thumbnail(&self) -> impl Future<Output = Option<Vec<u8>>> + Send;
}

/// A proxy made to the service's spec.
#[derive(Debug, Clone)]
pub struct MadeProxy {
    pub path: PathBuf,
    /// The clip's thumbnail, if it was taken while the proxy was made.
    pub thumbnail: Option<Vec<u8>>,
}

#[derive(Debug, Clone)]
pub enum UploadError {
    SignedOut,
    /// Worth trying again later: the network, the service, or a session it didn't take.
    Retry(String),
    /// Trying again won't help: the clip's file, or the service said no to it.
    Failed(String),
}

impl std::fmt::Display for UploadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::SignedOut => f.write_str("Sign in to upload clips"),
            Self::Retry(message) | Self::Failed(message) => f.write_str(message),
        }
    }
}

impl From<ServiceError> for UploadError {
    fn from(error: ServiceError) -> Self {
        match error {
            ServiceError::Unreachable(_) | ServiceError::Unauthorized { .. } => {
                Self::Retry(error.to_string())
            }
            ServiceError::Rejected { .. } => Self::Failed(error.to_string()),
        }
    }
}

/// Uploads `clip`, if the service doesn't have it already, with its proxy and thumbnail from
/// `media`. Its clip ID. `on_created` gets the clip's ID as soon as there is one; `on_progress`
/// gets the bytes of the original the service has, after each part.
pub async fn upload(
    service: &Service,
    tokens: &impl TokenSource,
    clip: &Clip,
    media: &impl ClipMedia,
    on_created: impl Fn(&str) + Sync,
    on_progress: impl Fn(u64) + Sync,
) -> Result<String, UploadError> {
    let create = create_clip(clip)?;
    // A complete that finds the parts don't add up discards the upload; the next create starts a
    // new one, so that's tried once more before giving up.
    for attempt in 0..2 {
        let created = service.create(&token(tokens).await?, &create).await?;
        on_created(&created.clip_id);
        if !created.uploaded {
            // Before the parts, so Gemini looks at the clip while they upload.
            let thumbnail = match upload_proxy(service, tokens, &created.clip_id, media).await {
                Some(jpeg) => Some(jpeg),
                None => media.thumbnail().await,
            };
            // Before the parts too: completing the upload is what records it.
            if let Some(jpeg) = &thumbnail {
                upload_thumbnail(service, tokens, &created.clip_id, jpeg).await;
            }
            match upload_parts(service, tokens, clip, &created.clip_id, &on_progress).await {
                Err(UploadError::Failed(message)) if message == MISMATCH && attempt == 0 => {
                    continue;
                }
                result => result?,
            }
        }
        on_progress(clip.size_bytes);
        return Ok(created.clip_id);
    }
    Err(UploadError::Failed(MISMATCH.into()))
}

/// Sends an uploaded clip to be analyzed and cut. Asking again for one that's already been sent
/// says where it is rather than starting over.
pub async fn process(
    service: &Service,
    tokens: &impl TokenSource,
    clip_id: &str,
) -> Result<ProcessedClip, UploadError> {
    Ok(service.process(&token(tokens).await?, clip_id).await?)
}

const MISMATCH: &str =
    "The uploaded clip didn't match the file. Has it changed since it was saved?";

/// CreateClip's limits (MAX_PIPELINE_CLIP_DURATION_SEC and RAW.maxBytes in projects/clipper/contracts),
/// which typify doesn't check for numbers.
const MAX_DURATION_SEC: f64 = 600.0;
const MAX_SIZE_BYTES: u64 = 5 * 1024 * 1024 * 1024;

fn create_clip(clip: &Clip) -> Result<CreateClip, UploadError> {
    let invalid = |error: String| UploadError::Failed(format!("Can't upload this clip: {error}"));
    if clip.duration_sec > MAX_DURATION_SEC {
        return Err(invalid("it's longer than 10 minutes".into()));
    }
    if clip.size_bytes > MAX_SIZE_BYTES {
        return Err(invalid("it's bigger than 5 GB".into()));
    }
    if clip.size_bytes == 0 || clip.duration_sec <= 0.0 {
        return Err(invalid("it's empty".into()));
    }
    let json = serde_json::json!({
        "checksumCrc64nvme": clip.checksum_crc64nvme,
        "sizeBytes": clip.size_bytes,
        "durationSec": clip.duration_sec,
        "originalPath": clip.path.to_string_lossy(),
        "game": clip.game,
        "recordedAt": clip.recorded_at,
    });
    // Goes through serde so the contract's limits (size, duration, checksum shape) are checked.
    serde_json::from_value(json).map_err(|error| invalid(error.to_string()))
}

/// Makes the clip's proxy to the service's spec, uploads it, and has the service check it (and,
/// with AI clips on, start analyzing it). Whatever goes wrong, the service makes its own proxy
/// from the original, so it's only logged. The thumbnail taken while making it, if it was made.
async fn upload_proxy(
    service: &Service,
    tokens: &impl TokenSource,
    clip_id: &str,
    media: &impl ClipMedia,
) -> Option<Vec<u8>> {
    let spec = async {
        let token = token(tokens).await.map_err(|error| error.to_string())?;
        service
            .proxy_spec(&token, clip_id)
            .await
            .map_err(|error| error.to_string())
    }
    .await;
    let spec = match spec {
        Ok(spec) => spec,
        Err(error) => {
            tracing::info!(clip_id, %error, "no proxy for this clip; the service makes its own");
            return None;
        }
    };
    let made = match media.proxy(&spec).await {
        Ok(made) => made,
        Err(error) => {
            tracing::warn!(clip_id, %error, "couldn't make the clip's proxy; the service makes its own");
            return None;
        }
    };
    match send_proxy(service, tokens, clip_id, &spec, &made.path).await {
        Ok(analyzing) => tracing::info!(clip_id, analyzing, "uploaded the clip's proxy"),
        Err(error) => {
            tracing::warn!(clip_id, %error, "the clip's proxy didn't make it; the service makes its own")
        }
    }
    made.thumbnail
}

/// Signs, PUTs and completes the proxy at `path`. Whether its analysis started.
async fn send_proxy(
    service: &Service,
    tokens: &impl TokenSource,
    clip_id: &str,
    spec: &ProxySpec,
    path: &Path,
) -> Result<bool, String> {
    let bytes = tokio::fs::read(path)
        .await
        .map_err(|error| format!("couldn't read it: {error}"))?;
    let max_bytes = u64::try_from(spec.max_bytes).unwrap_or(0);
    let size_bytes = std::num::NonZeroU64::new(bytes.len() as u64)
        .filter(|size| size.get() <= max_bytes)
        .ok_or_else(|| format!("its size ({} bytes) is out of range", bytes.len()))?;
    let version = u64::try_from(spec.version)
        .ok()
        .and_then(std::num::NonZeroU64::new)
        .ok_or_else(|| format!("the spec's version ({}) is out of range", spec.version))?;
    let sign = SignProxy {
        size_bytes,
        version,
    };
    let signed = service
        .sign_proxy(
            &token(tokens).await.map_err(|e| e.to_string())?,
            clip_id,
            &sign,
        )
        .await
        .map_err(|error| error.to_string())?;
    service
        .put_part(&signed.url, &signed.headers, bytes)
        .await
        .map_err(|error| error.to_string())?;
    let completed = service
        .complete_proxy(&token(tokens).await.map_err(|e| e.to_string())?, clip_id)
        .await
        .map_err(|error| error.to_string())?;
    Ok(completed.analyzing)
}

/// The service's limit on a thumbnail (MAX_ORIGINAL_THUMBNAIL_BYTES in projects/clipper/contracts).
const MAX_THUMBNAIL_BYTES: usize = 5 * 1024 * 1024;

/// Uploads the clip's thumbnail. It only decorates the list of originals, so a thumbnail that
/// doesn't make it is logged and the clip's upload goes on.
async fn upload_thumbnail(
    service: &Service,
    tokens: &impl TokenSource,
    clip_id: &str,
    jpeg: &[u8],
) {
    let result = async {
        let size_bytes = std::num::NonZeroU64::new(jpeg.len() as u64)
            .filter(|_| jpeg.len() <= MAX_THUMBNAIL_BYTES)
            .ok_or_else(|| format!("its size ({} bytes) is out of range", jpeg.len()))?;
        let sign = SignThumbnail { size_bytes };
        let token = token(tokens).await.map_err(|error| error.to_string())?;
        let signed = service
            .sign_thumbnail(&token, clip_id, &sign)
            .await
            .map_err(|error| error.to_string())?;
        service
            .put_part(&signed.url, &signed.headers, jpeg.to_vec())
            .await
            .map_err(|error| error.to_string())
    }
    .await;
    if let Err(error) = result {
        tracing::warn!(clip_id, %error, "couldn't upload the clip's thumbnail");
    }
}

async fn token(tokens: &impl TokenSource) -> Result<String, UploadError> {
    match tokens.token().await {
        Ok(Some(token)) => Ok(token),
        Ok(None) => Err(UploadError::SignedOut),
        Err(message) => Err(UploadError::Retry(message)),
    }
}

async fn upload_parts(
    service: &Service,
    tokens: &impl TokenSource,
    clip: &Clip,
    clip_id: &str,
    on_progress: &(impl Fn(u64) + Sync),
) -> Result<(), UploadError> {
    // complete says which parts are missing if any went astray, so go round again for those.
    for _ in 0..3 {
        let have = service.parts(&token(tokens).await?, clip_id).await?;
        if have.uploaded {
            return Ok(());
        }
        let part_bytes = u64::try_from(have.part_bytes).unwrap_or(0).max(1);
        let part_count = u32::try_from(have.part_count).unwrap_or(0);
        let layout = Layout {
            size: clip.size_bytes,
            part_bytes,
        };
        let done: Vec<u32> = have
            .parts
            .iter()
            .filter_map(|part| {
                let number = u32::try_from(part.part_number).ok()?;
                (u64::try_from(part.size_bytes).ok()? == layout.len(number)).then_some(number)
            })
            .collect();
        let mut sent: u64 = done.iter().map(|&number| layout.len(number)).sum();
        on_progress(sent);

        let missing: Vec<u32> = (1..=part_count)
            .filter(|number| !done.contains(number))
            .collect();
        for batch in missing.chunks(PARTS_AT_ONCE) {
            sent += put_parts(service, tokens, clip, clip_id, layout, batch).await?;
            on_progress(sent);
        }

        match service.complete(&token(tokens).await?, clip_id).await {
            Ok(_) => return Ok(()),
            Err(ServiceError::Rejected { status: 409, body })
                if !missing_parts(&body).is_empty() =>
            {
                tracing::warn!(clip_id, missing = ?missing_parts(&body), "completing found parts missing");
            }
            Err(ServiceError::Rejected { status: 422, .. }) => {
                return Err(UploadError::Failed(MISMATCH.into()));
            }
            Err(error) => return Err(error.into()),
        }
    }
    Err(UploadError::Retry(
        "Some parts of the clip didn't make it to storage".into(),
    ))
}

#[derive(Debug, Clone, Copy)]
struct Layout {
    size: u64,
    part_bytes: u64,
}

impl Layout {
    fn offset(self, number: u32) -> u64 {
        u64::from(number - 1) * self.part_bytes
    }

    fn len(self, number: u32) -> u64 {
        self.part_bytes
            .min(self.size.saturating_sub(self.offset(number)))
    }
}

/// Reads, signs and PUTs `numbers` together. The bytes they add up to.
async fn put_parts(
    service: &Service,
    tokens: &impl TokenSource,
    clip: &Clip,
    clip_id: &str,
    layout: Layout,
    numbers: &[u32],
) -> Result<u64, UploadError> {
    let mut file = tokio::fs::File::open(&clip.path)
        .await
        .map_err(|error| UploadError::Failed(format!("Couldn't open the clip: {error}")))?;
    let mut parts = Vec::with_capacity(numbers.len());
    for &number in numbers {
        let mut bytes = vec![0; layout.len(number) as usize];
        file.seek(SeekFrom::Start(layout.offset(number)))
            .await
            .and(file.read_exact(&mut bytes).await)
            .map_err(|error| UploadError::Failed(format!("Couldn't read the clip: {error}")))?;
        let checksum = crc64nvme(&bytes);
        parts.push((number, checksum, bytes));
    }

    for attempt in 1..=PUT_ATTEMPTS {
        // Signed fresh each round, since a URL from an earlier round may have run out.
        let sign = SignParts {
            parts: parts
                .iter()
                .map(|(number, checksum, _)| {
                    Ok(SignPartsPartsItem {
                        part_number: std::num::NonZeroU64::new(u64::from(*number)).ok_or(())?,
                        checksum_crc64nvme: checksum.parse().map_err(|_| ())?,
                    })
                })
                .collect::<Result<Vec<_>, ()>>()
                .map_err(|()| UploadError::Failed("Couldn't describe the clip's parts".into()))?,
        };
        let signed = service
            .sign_parts(&token(tokens).await?, clip_id, &sign)
            .await?;

        let mut puts = JoinSet::new();
        for signed in signed.parts {
            let Some((_, _, bytes)) = parts
                .iter()
                .find(|(number, _, _)| i64::from(*number) == signed.part_number)
            else {
                continue;
            };
            let service = service.clone();
            let bytes = bytes.clone();
            let part_number = signed.part_number;
            puts.spawn(async move {
                (
                    part_number,
                    service.put_part(&signed.url, &signed.headers, bytes).await,
                )
            });
        }
        let mut failed = None;
        while let Some(joined) = puts.join_next().await {
            let (part_number, result) = joined
                .map_err(|error| UploadError::Retry(format!("A part's upload stopped: {error}")))?;
            match result {
                Ok(()) => parts.retain(|(number, _, _)| i64::from(*number) != part_number),
                Err(error) => {
                    tracing::warn!(clip_id, part_number, attempt, %error, "part upload failed");
                    failed = Some(error);
                }
            }
        }
        match failed {
            None => return Ok(numbers.iter().map(|&number| layout.len(number)).sum()),
            Some(error) if attempt == PUT_ATTEMPTS => {
                return Err(UploadError::Retry(error.to_string()));
            }
            Some(_) => tokio::time::sleep(Duration::from_secs(2u64.pow(attempt))).await,
        }
    }
    unreachable!("the last attempt returns")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lays_out_parts_like_the_service() {
        let layout = Layout {
            size: 40,
            part_bytes: 16,
        };
        assert_eq!((layout.offset(1), layout.len(1)), (0, 16));
        assert_eq!((layout.offset(3), layout.len(3)), (32, 8));
    }

    #[test]
    fn checks_a_clip_against_the_contract() {
        let clip = Clip {
            path: "clip.mp4".into(),
            checksum_crc64nvme: "L2HCKdvbAQA=".into(),
            size_bytes: 13,
            duration_sec: 12.5,
            game: Some("Valorant".into()),
            recorded_at: Some("2026-12-05T21:04:11".into()),
        };
        assert!(create_clip(&clip).is_ok());
        let too_long = Clip {
            duration_sec: 601.0,
            ..clip
        };
        assert!(matches!(
            create_clip(&too_long),
            Err(UploadError::Failed(_))
        ));
    }
}
