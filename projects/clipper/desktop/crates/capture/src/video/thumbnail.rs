//! One frame of a saved clip, as a JPEG: what clipper-service lists the clip's original by.
//! Media Foundation's source reader decodes it (and converts it to RGB), so this needs no ffmpeg.

use std::path::Path;

use image::RgbImage;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::{self, FilterType};
use windows::Win32::Media::MediaFoundation::{
    IMF2DBuffer, IMFAttributes, IMFMediaBuffer, IMFSample, IMFSourceReader, MF_MT_DEFAULT_STRIDE,
    MF_MT_FRAME_SIZE, MF_MT_MAJOR_TYPE, MF_MT_SUBTYPE, MF_SOURCE_READER_ALL_STREAMS,
    MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, MF_SOURCE_READER_FIRST_VIDEO_STREAM,
    MF_SOURCE_READERF_ENDOFSTREAM, MFCreateAttributes, MFCreateMediaType,
    MFCreateSourceReaderFromURL, MFMediaType_Video, MFVideoFormat_RGB32,
};
use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
use windows::core::{GUID, HSTRING, Interface};

use super::encode::start_media_foundation;
use crate::d3d::win;

/// JPEG quality, 1-100.
const QUALITY: u8 = 85;
/// Seeking lands on the keyframe before the time asked for; this many frames past it at most are
/// decoded to reach the time (a few seconds of a high frame rate).
const MAX_FRAMES: u32 = 600;
/// Media Foundation's times are in 100-nanosecond units.
const TICKS_PER_SEC: f64 = 10_000_000.0;

/// The frame `at_sec` into the MP4 at `path`, as a JPEG at most `max_width` wide (never scaled
/// up). Blocking: it decodes from the nearest keyframe before `at_sec`.
pub fn jpeg(path: &Path, at_sec: f64, max_width: u32) -> Result<Vec<u8>, String> {
    start_media_foundation()?;
    let reader = open(path)?;
    let (width, height, stride) = frame_layout(&reader)?;
    let sample = frame_at(&reader, at_sec)?;
    let bgrx = copy_pixels(&sample, width, height, stride)?;
    encode(&bgrx, width, height, max_width)
}

/// A source reader for the file's first video stream, decoding to 32-bit RGB.
fn open(path: &Path) -> Result<IMFSourceReader, String> {
    unsafe {
        let mut attributes: Option<IMFAttributes> = None;
        MFCreateAttributes(&mut attributes, 1).map_err(win("MFCreateAttributes"))?;
        let attributes = attributes.ok_or("MFCreateAttributes returned nothing")?;
        // Converts the decoder's YUV to RGB in software, which is plenty for one frame.
        attributes
            .SetUINT32(&MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, 1)
            .map_err(win("enable video processing"))?;
        let reader = MFCreateSourceReaderFromURL(&HSTRING::from(path.as_os_str()), &attributes)
            .map_err(win("open the clip"))?;
        reader
            .SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false)
            .map_err(win("deselect streams"))?;
        reader
            .SetStreamSelection(MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32, true)
            .map_err(win("select the video stream"))?;
        let rgb = MFCreateMediaType().map_err(win("MFCreateMediaType"))?;
        rgb.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)
            .map_err(win("set the major type"))?;
        rgb.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_RGB32)
            .map_err(win("set RGB32"))?;
        reader
            .SetCurrentMediaType(MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32, None, &rgb)
            .map_err(win("decode to RGB32"))?;
        Ok(reader)
    }
}

/// The decoded frames' width, height and stride in bytes. A negative stride is a bottom-up image.
fn frame_layout(reader: &IMFSourceReader) -> Result<(u32, u32, i32), String> {
    unsafe {
        let output = reader
            .GetCurrentMediaType(MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32)
            .map_err(win("read the output type"))?;
        let size = output
            .GetUINT64(&MF_MT_FRAME_SIZE)
            .map_err(win("read the frame size"))?;
        let (width, height) = ((size >> 32) as u32, size as u32);
        if width == 0 || height == 0 {
            return Err("the clip's video has no size".into());
        }
        // Uncompressed RGB without a stride is bottom-up, as Media Foundation's docs say.
        let stride = output
            .GetUINT32(&MF_MT_DEFAULT_STRIDE)
            .map(|stride| stride as i32)
            .unwrap_or(-((width * 4) as i32));
        Ok((width, height, stride))
    }
}

/// The first frame at or after `at_sec`, or the last one before the end if there's none.
fn frame_at(reader: &IMFSourceReader, at_sec: f64) -> Result<IMFSample, String> {
    let target = (at_sec.max(0.0) * TICKS_PER_SEC) as i64;
    unsafe {
        reader
            .SetCurrentPosition(&GUID::zeroed(), &PROPVARIANT::from(target))
            .map_err(win("seek"))?;
        let mut last = None;
        for _ in 0..MAX_FRAMES {
            let mut flags = 0u32;
            let mut timestamp = 0i64;
            let mut sample: Option<IMFSample> = None;
            reader
                .ReadSample(
                    MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32,
                    0,
                    None,
                    Some(&mut flags),
                    Some(&mut timestamp),
                    Some(&mut sample),
                )
                .map_err(win("decode a frame"))?;
            if let Some(sample) = sample {
                if timestamp >= target {
                    return Ok(sample);
                }
                last = Some(sample);
            }
            if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                break;
            }
        }
        last.ok_or_else(|| "the clip has no frames to show".into())
    }
}

/// The sample's pixels, top row first, `width * 4` bytes a row (B, G, R, unused).
fn copy_pixels(
    sample: &IMFSample,
    width: u32,
    height: u32,
    stride: i32,
) -> Result<Vec<u8>, String> {
    let row = width as usize * 4;
    let mut pixels = vec![0u8; row * height as usize];
    unsafe {
        let buffer: IMFMediaBuffer = sample
            .ConvertToContiguousBuffer()
            .map_err(win("read the frame"))?;
        // A 2D buffer knows its own stride, which can differ from the media type's.
        if let Ok(buffer_2d) = buffer.cast::<IMF2DBuffer>() {
            let mut scanline0 = std::ptr::null_mut();
            let mut pitch = 0i32;
            buffer_2d
                .Lock2D(&mut scanline0, &mut pitch)
                .map_err(win("lock the frame"))?;
            copy_rows(scanline0, pitch, row, height, &mut pixels);
            let _ = buffer_2d.Unlock2D();
        } else {
            let mut data = std::ptr::null_mut();
            let mut length = 0u32;
            buffer
                .Lock(&mut data, None, Some(&mut length))
                .map_err(win("lock the frame"))?;
            let needed = stride.unsigned_abs() as usize * height as usize;
            if (length as usize) < needed {
                let _ = buffer.Unlock();
                return Err("the decoded frame is smaller than its size says".into());
            }
            // A bottom-up image's first row in memory is its last; start from the top row.
            let scanline0 = if stride < 0 {
                data.add(stride.unsigned_abs() as usize * (height as usize - 1))
            } else {
                data
            };
            copy_rows(scanline0, stride, row, height, &mut pixels);
            let _ = buffer.Unlock();
        }
    }
    Ok(pixels)
}

/// Copies `height` rows of `row` bytes from `scanline0` (the top row), `pitch` bytes apart.
///
/// # Safety
/// `scanline0` must point at the top row of a locked buffer holding `height` rows `pitch` apart.
unsafe fn copy_rows(scanline0: *const u8, pitch: i32, row: usize, height: u32, out: &mut [u8]) {
    for y in 0..height as usize {
        let source = unsafe { scanline0.offset(pitch as isize * y as isize) };
        let source = unsafe { std::slice::from_raw_parts(source, row) };
        out[y * row..(y + 1) * row].copy_from_slice(source);
    }
}

/// B, G, R, unused pixels as a JPEG, scaled down to `max_width` if wider.
pub(crate) fn encode(
    bgrx: &[u8],
    width: u32,
    height: u32,
    max_width: u32,
) -> Result<Vec<u8>, String> {
    let rgb: Vec<u8> = bgrx
        .as_chunks::<4>()
        .0
        .iter()
        .flat_map(|[b, g, r, _]| [*r, *g, *b])
        .collect();
    let mut image = RgbImage::from_raw(width, height, rgb).ok_or("the frame's size is off")?;
    if width > max_width {
        let scaled_height = scaled_height(width, height, max_width);
        image = imageops::resize(&image, max_width, scaled_height, FilterType::Triangle);
    }
    let mut jpeg = Vec::new();
    JpegEncoder::new_with_quality(&mut jpeg, QUALITY)
        .encode_image(&image)
        .map_err(|error| format!("couldn't write the JPEG: {error}"))?;
    Ok(jpeg)
}

/// The height that keeps the aspect ratio at `max_width`, rounded to even and at least 2.
fn scaled_height(width: u32, height: u32, max_width: u32) -> u32 {
    let exact = f64::from(height) * f64::from(max_width) / f64::from(width);
    ((exact / 2.0).round() as u32 * 2).max(2)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_aspect_ratio_when_scaling_down() {
        assert_eq!(scaled_height(3840, 2160, 1280), 720);
        assert_eq!(scaled_height(2560, 1080, 1280), 540);
        assert_eq!(scaled_height(1000, 1, 10), 2);
    }

    #[test]
    fn swaps_bgr_to_rgb_and_writes_a_jpeg() {
        // Two pixels: blue, then red, as B, G, R, X.
        let jpeg = encode(&[255, 0, 0, 0, 0, 0, 255, 0], 2, 1, 1280).unwrap();
        assert_eq!(&jpeg[..2], &[0xFF, 0xD8]);
    }
}
