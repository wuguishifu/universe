//! CRC64-NVME, base64 of its 8 bytes big-endian: S3's `x-amz-checksum-crc64nvme`, and how
//! clipper-service tells uploads of the same file apart.

use std::path::Path;

use base64::Engine;
use tokio::io::AsyncReadExt;

pub fn crc64nvme(bytes: &[u8]) -> String {
    let mut digest = crc64fast_nvme::Digest::new();
    digest.write(bytes);
    encode(digest.sum64())
}

/// A whole file's checksum and size, read in 4 MiB chunks.
pub async fn crc64nvme_file(path: &Path) -> std::io::Result<(String, u64)> {
    let mut file = tokio::fs::File::open(path).await?;
    let mut digest = crc64fast_nvme::Digest::new();
    let mut buffer = vec![0; 4 * 1024 * 1024];
    let mut size = 0u64;
    loop {
        let read = file.read(&mut buffer).await?;
        if read == 0 {
            break;
        }
        digest.write(&buffer[..read]);
        size += read as u64;
    }
    Ok((encode(digest.sum64()), size))
}

fn encode(sum: u64) -> String {
    base64::engine::general_purpose::STANDARD.encode(sum.to_be_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The values the AWS SDK's CRC64-NVME gives, which is what S3 checks parts against.
    #[test]
    fn matches_s3() {
        assert_eq!(crc64nvme(b""), "AAAAAAAAAAA=");
        assert_eq!(crc64nvme(b"hello clipper"), "L2HCKdvbAQA=");
        assert_eq!(crc64nvme(&[b'x'; 100_000]), "bxiu7CF/7NI=");
    }

    #[tokio::test]
    async fn reads_a_file_in_chunks() {
        let path = std::env::temp_dir().join(format!("clipper-crc-{}", std::process::id()));
        let bytes = vec![b'x'; 9 * 1024 * 1024 + 3];
        std::fs::write(&path, &bytes).unwrap();
        let (checksum, size) = crc64nvme_file(&path).await.unwrap();
        let _ = std::fs::remove_file(&path);
        assert_eq!((checksum, size), (crc64nvme(&bytes), bytes.len() as u64));
    }
}
