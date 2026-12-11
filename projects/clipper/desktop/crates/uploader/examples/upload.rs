//! Uploads an MP4 to clipper-service the way the app uploads a saved clip, for trying the service
//! out without the app. Clips belong to users, so it takes a signed-in user's Convex Auth token (a
//! web app's session has one), not the API token.
//!
//!   CLIPPER_SERVICE_URL=http://localhost:3008 CLIPPER_USER_TOKEN=... \
//!     cargo run -p clipper-uploader --example upload -- clip.mp4 [--thumbnail frame.jpg] \
//!       [--proxy proxy.mp4] [--process]
//!
//! `--thumbnail` uploads a JPEG as the original's thumbnail, as the app does with a frame it
//! decodes. `--proxy` uploads an MP4 already made to the service's spec as the clip's Gemini proxy
//! (clipper-capture's `proxy` example makes one), as the app does with the one it makes; with AI
//! clips on, that starts its analysis. `--process` sends it to be analyzed and cut afterwards; both
//! spend Gemini credit.

use std::path::PathBuf;

use clipper_contracts::ProxySpec;
use clipper_uploader::service::Service;
use clipper_uploader::upload::{self, Clip, ClipMedia, MadeProxy, TokenSource};
use clipper_uploader::{checksum, mp4};

struct UserToken(String);

impl TokenSource for UserToken {
    async fn token(&self) -> Result<Option<String>, String> {
        Ok(Some(self.0.clone()))
    }
}

/// What's given on the command line.
struct Files {
    thumbnail: Option<Vec<u8>>,
    proxy: Option<PathBuf>,
}

impl ClipMedia for Files {
    async fn proxy(&self, spec: &ProxySpec) -> Result<MadeProxy, String> {
        println!("proxy spec: {spec:?}");
        let path = self.proxy.clone().ok_or("no --proxy")?;
        Ok(MadeProxy {
            path,
            thumbnail: None,
        })
    }

    async fn thumbnail(&self) -> Option<Vec<u8>> {
        self.thumbnail.clone()
    }
}

#[tokio::main]
async fn main() -> Result<(), String> {
    const USAGE: &str =
        "usage: upload <clip.mp4> [--thumbnail <frame.jpg>] [--proxy <proxy.mp4>] [--process]";
    let mut args = std::env::args().skip(1);
    let path = PathBuf::from(args.next().ok_or(USAGE)?);
    let mut process = false;
    let mut thumbnail = None;
    let mut proxy = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--process" => process = true,
            "--thumbnail" => {
                let file = args.next().ok_or(USAGE)?;
                thumbnail = Some(std::fs::read(&file).map_err(|error| format!("{file}: {error}"))?);
            }
            "--proxy" => proxy = Some(PathBuf::from(args.next().ok_or(USAGE)?)),
            _ => return Err(USAGE.into()),
        }
    }
    let url = std::env::var("CLIPPER_SERVICE_URL").unwrap_or("http://localhost:3008".into());
    let token =
        UserToken(std::env::var("CLIPPER_USER_TOKEN").map_err(|_| "set CLIPPER_USER_TOKEN")?);

    let (checksum_crc64nvme, size_bytes) = checksum::crc64nvme_file(&path)
        .await
        .map_err(|error| error.to_string())?;
    let duration_sec = mp4::duration_sec(&path).ok_or("not an MP4 with a duration")?;
    println!(
        "{} · {size_bytes} bytes · {duration_sec:.2} s · {checksum_crc64nvme}",
        path.display()
    );

    let service = Service::new(&url);
    let clip = Clip {
        path,
        checksum_crc64nvme,
        size_bytes,
        duration_sec,
        game: None,
        recorded_at: None,
    };
    let clip_id = upload::upload(
        &service,
        &token,
        &clip,
        &Files { thumbnail, proxy },
        |clip_id| println!("clip {clip_id}"),
        |bytes| println!("{bytes} of {size_bytes} bytes uploaded"),
    )
    .await
    .map_err(|error| error.to_string())?;
    println!("uploaded clip {clip_id}");

    if process {
        let processed = upload::process(&service, &token, &clip_id)
            .await
            .map_err(|error| error.to_string())?;
        println!("{processed:?}");
    }
    Ok(())
}
