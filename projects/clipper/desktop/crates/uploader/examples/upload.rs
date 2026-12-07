//! Uploads an MP4 to clipper-service the way the app uploads a saved clip, for trying the service
//! out without the app. Clips belong to users, so it takes a signed-in user's Convex Auth token (a
//! web app's session has one), not the API token.
//!
//!   CLIPPER_SERVICE_URL=http://localhost:3008 CLIPPER_USER_TOKEN=... \
//!     cargo run -p clipper-uploader --example upload -- clip.mp4 [--process]
//!
//! `--process` sends it to be analyzed and cut afterwards, which spends Gemini credit.

use std::path::PathBuf;

use clipper_uploader::service::Service;
use clipper_uploader::upload::{self, Clip, TokenSource};
use clipper_uploader::{checksum, mp4};

struct UserToken(String);

impl TokenSource for UserToken {
    async fn token(&self) -> Result<Option<String>, String> {
        Ok(Some(self.0.clone()))
    }
}

#[tokio::main]
async fn main() -> Result<(), String> {
    let mut args = std::env::args().skip(1);
    let path = PathBuf::from(args.next().ok_or("usage: upload <clip.mp4> [--process]")?);
    let process = args.any(|arg| arg == "--process");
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
