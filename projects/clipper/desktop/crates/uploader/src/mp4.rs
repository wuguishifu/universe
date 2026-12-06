//! A clip's duration, from its MP4's movie header (`moov/mvhd`), so it needs no ffprobe.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// The duration in seconds, or None if it isn't an MP4 with a movie header.
pub fn duration_sec(path: &Path) -> Option<f64> {
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let (moov_start, moov_end) = find_box(&mut file, 0, len, b"moov")?;
    let (mvhd_start, _) = find_box(&mut file, moov_start, moov_end, b"mvhd")?;
    file.seek(SeekFrom::Start(mvhd_start)).ok()?;
    let mut version = [0u8; 4];
    file.read_exact(&mut version).ok()?;
    let (timescale, duration) = if version[0] == 1 {
        // creation (8), modification (8), timescale (4), duration (8)
        let mut header = [0u8; 28];
        file.read_exact(&mut header).ok()?;
        (
            u32::from_be_bytes(header[16..20].try_into().ok()?),
            u64::from_be_bytes(header[20..28].try_into().ok()?),
        )
    } else {
        // creation (4), modification (4), timescale (4), duration (4)
        let mut header = [0u8; 16];
        file.read_exact(&mut header).ok()?;
        (
            u32::from_be_bytes(header[8..12].try_into().ok()?),
            u64::from(u32::from_be_bytes(header[12..16].try_into().ok()?)),
        )
    };
    (timescale > 0).then(|| duration as f64 / f64::from(timescale))
}

/// The first box of `kind` between `start` and `end`: where its contents start and end.
fn find_box(file: &mut File, start: u64, end: u64, kind: &[u8; 4]) -> Option<(u64, u64)> {
    let mut at = start;
    while at + 8 <= end {
        file.seek(SeekFrom::Start(at)).ok()?;
        let mut header = [0u8; 8];
        file.read_exact(&mut header).ok()?;
        let size32 = u32::from_be_bytes(header[0..4].try_into().ok()?);
        let (size, header_len) = match size32 {
            // Runs to the end of its parent.
            0 => (end - at, 8),
            // A 64-bit size follows.
            1 => {
                let mut large = [0u8; 8];
                file.read_exact(&mut large).ok()?;
                (u64::from_be_bytes(large), 16)
            }
            size => (u64::from(size), 8),
        };
        // checked_add: a corrupt 64-bit size near u64::MAX would otherwise wrap past `end`.
        let box_end = at.checked_add(size)?;
        if size < header_len || box_end > end {
            return None;
        }
        if &header[4..8] == kind {
            return Some((at + header_len, box_end));
        }
        at = box_end;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mp4_box(kind: &[u8; 4], contents: &[u8]) -> Vec<u8> {
        let mut bytes = ((contents.len() + 8) as u32).to_be_bytes().to_vec();
        bytes.extend_from_slice(kind);
        bytes.extend_from_slice(contents);
        bytes
    }

    #[test]
    fn reads_the_movie_headers_duration() {
        // version 0: flags, creation, modification, timescale 1000, duration 120500
        let mut mvhd = vec![0u8; 12];
        mvhd.extend_from_slice(&1000u32.to_be_bytes());
        mvhd.extend_from_slice(&120_500u32.to_be_bytes());
        mvhd.extend_from_slice(&[0u8; 80]);
        let moov = mp4_box(
            b"moov",
            &[mp4_box(b"trak", &[0; 16]), mp4_box(b"mvhd", &mvhd)].concat(),
        );
        // moov after mdat, as ffmpeg writes it without faststart.
        let file = [
            mp4_box(b"ftyp", b"isom0000"),
            mp4_box(b"mdat", &[0; 64]),
            moov,
        ]
        .concat();

        let path = std::env::temp_dir().join(format!("clipper-mp4-{}.mp4", std::process::id()));
        std::fs::write(&path, file).unwrap();
        let duration = duration_sec(&path);
        let _ = std::fs::remove_file(&path);
        assert_eq!(duration, Some(120.5));
    }

    #[test]
    fn says_nothing_for_a_box_size_that_would_overflow() {
        // A 64-bit size (size32 = 1) of u64::MAX, after 8 bytes of ftyp.
        let mut file = mp4_box(b"ftyp", &[]);
        file.extend_from_slice(&1u32.to_be_bytes());
        file.extend_from_slice(b"mdat");
        file.extend_from_slice(&u64::MAX.to_be_bytes());
        file.extend_from_slice(&[0; 16]);

        let path = std::env::temp_dir().join(format!("clipper-mp4-big-{}.mp4", std::process::id()));
        std::fs::write(&path, file).unwrap();
        let duration = duration_sec(&path);
        let _ = std::fs::remove_file(&path);
        assert_eq!(duration, None);
    }

    #[test]
    fn says_nothing_for_a_file_that_isnt_one() {
        let path = std::env::temp_dir().join(format!("clipper-not-mp4-{}", std::process::id()));
        std::fs::write(&path, b"not an mp4 at all").unwrap();
        let duration = duration_sec(&path);
        let _ = std::fs::remove_file(&path);
        assert_eq!(duration, None);
    }
}
