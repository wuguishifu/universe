//! The proxy's audio: the original's first track (the recorder's mix of every source) decoded
//! with Windows' AAC decoder, trimmed to where FFmpeg plays it from, mixed down to mono and
//! encoded again with Windows' AAC encoder (crate::audio_encode).

use std::fs::File;
use std::mem::ManuallyDrop;
use std::sync::atomic::{AtomicBool, Ordering};

use windows::Win32::Media::MediaFoundation::{
    CLSID_MSAACDecMFT, IMFTransform, MF_E_NOTACCEPTING, MF_E_TRANSFORM_NEED_MORE_INPUT,
    MF_E_TRANSFORM_STREAM_CHANGE, MF_MT_AAC_PAYLOAD_TYPE, MF_MT_AUDIO_BITS_PER_SAMPLE,
    MF_MT_AUDIO_NUM_CHANNELS, MF_MT_AUDIO_SAMPLES_PER_SECOND, MF_MT_MAJOR_TYPE, MF_MT_SUBTYPE,
    MF_MT_USER_DATA, MFAudioFormat_AAC, MFAudioFormat_PCM, MFCreateMediaType, MFCreateMemoryBuffer,
    MFCreateSample, MFMediaType_Audio, MFT_MESSAGE_COMMAND_DRAIN,
    MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, MFT_MESSAGE_NOTIFY_END_OF_STREAM,
    MFT_MESSAGE_NOTIFY_START_OF_STREAM, MFT_OUTPUT_DATA_BUFFER, MFT_OUTPUT_STREAM_PROVIDES_SAMPLES,
};
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};

use super::ProxyError;
use super::source::{Timeline, aac_config, read_sample, rescale};
use crate::Timestamp;
use crate::audio_encode::{AacEncoder, SAMPLES_PER_PACKET};
use crate::cut::SourceTrack;
use crate::d3d::win;

const TICKS: i64 = Timestamp::TICKS_PER_SECOND;

/// The proxy's audio track, encoded.
pub struct Audio {
    /// The encoder's `AudioSpecificConfig`.
    pub config: Vec<u8>,
    pub sample_rate: u32,
    /// AAC packets of [`SAMPLES_PER_PACKET`] samples each.
    pub packets: Vec<Vec<u8>>,
    /// Where the first packet's first sample is, in samples from the proxy's start: negative
    /// for the encoder's priming, which the MP4's edit list skips.
    pub start: i64,
}

/// Decodes `track` and encodes its sound as mono AAC at `bitrate` bits a second, on the
/// proxy's timeline. `None` if none of it plays.
pub fn encode(
    file: &mut File,
    track: &SourceTrack,
    timeline: Timeline,
    bitrate: u32,
    cancel: &AtomicBool,
) -> Result<Option<Audio>, ProxyError> {
    let format = aac_config(&track.entry)?;
    let mut decoder = Decoder::new(&format.specific, format.sample_rate, format.channels)?;
    let mut mono = Mono::new(timeline);
    for sample in &track.samples {
        if cancel.load(Ordering::Relaxed) {
            return Err(ProxyError::Cancelled);
        }
        let data = read_sample(file, sample)?;
        decoder.decode(
            &data,
            timeline.ticks(sample.time),
            timeline.ticks(i64::from(sample.duration)),
            &mut mono,
        )?;
    }
    decoder.finish(&mut mono)?;
    let Some(rate) = mono.rate else {
        return Ok(None);
    };
    if mono.pcm.is_empty() {
        return Ok(None);
    }

    let mut encoder = AacEncoder::with_format(rate, 1, bitrate)?;
    let bytes: Vec<u8> = mono.pcm.iter().flat_map(|s| s.to_le_bytes()).collect();
    let mut packets = Vec::new();
    // In pieces, so a cancel isn't waiting on a whole recording's audio.
    for chunk in bytes.chunks(rate as usize * 2) {
        if cancel.load(Ordering::Relaxed) {
            return Err(ProxyError::Cancelled);
        }
        packets.extend(encoder.encode_pcm16(Timestamp(0), chunk)?);
    }
    packets.extend(encoder.finish()?);
    // Windows' encoder puts out one packet of its own (its priming) before the first that holds
    // the input: the first packet's samples are before the audio starts.
    let start = mono.start - i64::from(SAMPLES_PER_PACKET) * PRIMING_PACKETS;
    Ok(Some(Audio {
        config: encoder.specific_config().to_vec(),
        sample_rate: rate,
        packets: packets.into_iter().map(|p| p.data.to_vec()).collect(),
        start,
    }))
}

/// Packets Windows' AAC encoder puts out before the first holding its input.
const PRIMING_PACKETS: i64 = 0;

/// Decoded audio as it's collected: mixed down to mono and trimmed to the edit list.
struct Mono {
    timeline: Timeline,
    rate: Option<u32>,
    /// Where the next decoded frame is in the track's media, in samples, once known.
    next: Option<i64>,
    /// Where the first kept sample is, in samples from the proxy's start.
    start: i64,
    pcm: Vec<i16>,
}

impl Mono {
    fn new(timeline: Timeline) -> Self {
        Self {
            timeline,
            rate: None,
            next: None,
            start: 0,
            pcm: Vec::new(),
        }
    }

    /// Adds decoded 16-bit frames of `channels` channels at `rate`, the first at `time` (decoder
    /// ticks) if it's the first.
    fn add(&mut self, rate: u32, channels: usize, time: i64, pcm: &[i16]) {
        let channels = channels.max(1);
        if self.rate.is_some_and(|r| r != rate) {
            // A rate change mid-track: there's no sensible way to carry on in one track.
            return;
        }
        self.rate = Some(rate);
        // Counted from the decoder's first time on, rather than taking each output's (rounded to
        // ticks), so rounding doesn't add up.
        let first = *self
            .next
            .get_or_insert_with(|| rescale(time, i64::from(rate), TICKS));
        let frames = pcm.len() / channels;
        self.next = Some(first + frames as i64);
        // The edit starts `skip` into the media: samples before it aren't played.
        let skip = rescale(
            self.timeline.skip,
            i64::from(rate),
            i64::from(self.timeline.timescale),
        );
        // The edit's start on the proxy's timeline, in samples.
        let edit = rescale(
            self.timeline.empty - self.timeline.origin,
            i64::from(rate),
            TICKS,
        );
        for (i, frame) in pcm.chunks_exact(channels).enumerate() {
            let media = first + i as i64;
            let at = edit + media - skip;
            if media < skip || at < 0 {
                continue;
            }
            if self.pcm.is_empty() {
                self.start = at;
            }
            let sum: i32 = frame.iter().map(|&s| i32::from(s)).sum();
            self.pcm.push((sum / channels as i32) as i16);
        }
    }
}

/// Windows' AAC decoder, to 16-bit PCM.
struct Decoder {
    transform: IMFTransform,
    provides_samples: bool,
    buffer_size: u32,
    rate: u32,
    channels: usize,
}

impl Decoder {
    fn new(specific: &[u8], rate: u32, channels: u16) -> Result<Self, String> {
        let transform: IMFTransform =
            unsafe { CoCreateInstance(&CLSID_MSAACDecMFT, None, CLSCTX_INPROC_SERVER) }
                .map_err(win("Windows' AAC decoder isn't available"))?;
        let input = unsafe { MFCreateMediaType() }.map_err(win("MFCreateMediaType"))?;
        // HEAACWAVEINFO after the WAVEFORMATEX: raw AAC, no profile given, then the
        // AudioSpecificConfig.
        let mut user_data = vec![0u8, 0, 0xfe, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        user_data.extend_from_slice(specific);
        unsafe {
            input
                .SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)
                .and_then(|()| input.SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_AAC))
                .and_then(|()| input.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, rate))
                .and_then(|()| input.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, u32::from(channels)))
                .and_then(|()| input.SetUINT32(&MF_MT_AAC_PAYLOAD_TYPE, 0))
                .and_then(|()| input.SetBlob(&MF_MT_USER_DATA, &user_data))
                .map_err(win("couldn't describe the recording's audio"))?;
            transform
                .SetInputType(0, &input, 0)
                .map_err(win("the AAC decoder won't take the recording's audio"))?;
        }
        let mut decoder = Self {
            transform,
            provides_samples: false,
            buffer_size: 0,
            rate,
            channels: usize::from(channels),
        };
        decoder.set_output_type()?;
        unsafe {
            decoder
                .transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)
                .and_then(|()| {
                    decoder
                        .transform
                        .ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)
                })
                .map_err(win("couldn't start decoding audio"))?;
        }
        Ok(decoder)
    }

    /// 16-bit PCM out, at whatever rate and channels it decodes to.
    fn set_output_type(&mut self) -> Result<(), String> {
        for i in 0.. {
            let Ok(offered) = (unsafe { self.transform.GetOutputAvailableType(0, i) }) else {
                break;
            };
            let pcm16 = unsafe { offered.GetGUID(&MF_MT_SUBTYPE) }.ok() == Some(MFAudioFormat_PCM)
                && unsafe { offered.GetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE) }.ok() == Some(16);
            if !pcm16 {
                continue;
            }
            unsafe { self.transform.SetOutputType(0, &offered, 0) }
                .map_err(win("the AAC decoder won't decode to PCM"))?;
            if let Ok(rate) = unsafe { offered.GetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND) } {
                self.rate = rate;
            }
            if let Ok(channels) = unsafe { offered.GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS) } {
                self.channels = channels as usize;
            }
            let info = unsafe { self.transform.GetOutputStreamInfo(0) }
                .map_err(win("output stream info"))?;
            self.provides_samples = info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES.0 as u32 != 0;
            self.buffer_size = info.cbSize.max(1 << 16);
            return Ok(());
        }
        Err("the AAC decoder won't decode to 16-bit PCM".into())
    }

    fn decode(
        &mut self,
        data: &[u8],
        time: i64,
        duration: i64,
        out: &mut Mono,
    ) -> Result<(), String> {
        let sample = unsafe { MFCreateSample() }.map_err(win("MFCreateSample"))?;
        let buffer = unsafe { MFCreateMemoryBuffer(data.len().max(1) as u32) }
            .map_err(win("MFCreateMemoryBuffer"))?;
        unsafe {
            let mut ptr = std::ptr::null_mut();
            buffer.Lock(&mut ptr, None, None).map_err(win("Lock"))?;
            std::ptr::copy_nonoverlapping(data.as_ptr(), ptr, data.len());
            buffer.Unlock().map_err(win("Unlock"))?;
            buffer
                .SetCurrentLength(data.len() as u32)
                .map_err(win("SetCurrentLength"))?;
            sample.AddBuffer(&buffer).map_err(win("AddBuffer"))?;
            sample
                .SetSampleTime(time)
                .and_then(|()| sample.SetSampleDuration(duration))
                .map_err(win("couldn't time audio"))?;
        }
        loop {
            match unsafe { self.transform.ProcessInput(0, &sample, 0) } {
                Err(e) if e.code() == MF_E_NOTACCEPTING => self.drain(out)?,
                Err(e) => return Err(format!("couldn't decode the recording's audio: {e}")),
                Ok(()) => return self.drain(out),
            }
        }
    }

    fn finish(&mut self, out: &mut Mono) -> Result<(), String> {
        unsafe {
            self.transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0)
                .and_then(|()| self.transform.ProcessMessage(MFT_MESSAGE_COMMAND_DRAIN, 0))
                .map_err(win("couldn't finish decoding audio"))?;
        }
        self.drain(out)
    }

    fn drain(&mut self, out: &mut Mono) -> Result<(), String> {
        loop {
            let sample = if self.provides_samples {
                None
            } else {
                let sample = unsafe { MFCreateSample() }.map_err(win("MFCreateSample"))?;
                let buffer = unsafe { MFCreateMemoryBuffer(self.buffer_size) }
                    .map_err(win("MFCreateMemoryBuffer"))?;
                unsafe { sample.AddBuffer(&buffer) }.map_err(win("AddBuffer"))?;
                Some(sample)
            };
            let mut buffers = [MFT_OUTPUT_DATA_BUFFER {
                dwStreamID: 0,
                pSample: ManuallyDrop::new(sample),
                dwStatus: 0,
                pEvents: ManuallyDrop::new(None),
            }];
            let mut status = 0;
            let result = unsafe { self.transform.ProcessOutput(0, &mut buffers, &mut status) };
            let [buffer] = buffers;
            let sample = ManuallyDrop::into_inner(buffer.pSample);
            drop(ManuallyDrop::into_inner(buffer.pEvents));
            match result {
                Err(e) if e.code() == MF_E_TRANSFORM_NEED_MORE_INPUT => return Ok(()),
                Err(e) if e.code() == MF_E_TRANSFORM_STREAM_CHANGE => {
                    self.set_output_type()?;
                    continue;
                }
                Err(e) => return Err(format!("couldn't decode the recording's audio: {e}")),
                Ok(()) => {}
            }
            let Some(sample) = sample else { continue };
            let time = unsafe { sample.GetSampleTime() }.unwrap_or(0);
            let buffer = unsafe { sample.ConvertToContiguousBuffer() }
                .map_err(win("couldn't read decoded audio"))?;
            let (mut data, mut len) = (std::ptr::null_mut(), 0u32);
            unsafe { buffer.Lock(&mut data, None, Some(&mut len)) }
                .map_err(win("couldn't read decoded audio"))?;
            let bytes = unsafe { std::slice::from_raw_parts(data, len as usize) };
            let pcm: Vec<i16> = bytes
                .as_chunks::<2>()
                .0
                .iter()
                .map(|b| i16::from_le_bytes(*b))
                .collect();
            let _ = unsafe { buffer.Unlock() };
            out.add(self.rate, self.channels, time, &pcm);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mixes_down_and_trims_to_the_edit() {
        // 48 kHz media, its edit skipping the first 1024 samples (AAC priming).
        let mut mono = Mono::new(Timeline {
            timescale: 48_000,
            empty: 0,
            skip: 1024,
            origin: 0,
        });
        let pcm: Vec<i16> = (0..2048).flat_map(|i| [i as i16, i as i16 + 2]).collect();
        mono.add(48_000, 2, 0, &pcm);
        assert_eq!(mono.start, 0);
        assert_eq!(mono.pcm.len(), 1024);
        assert_eq!(mono.pcm[0], 1025);
    }

    #[test]
    fn delays_a_track_that_starts_late() {
        // An empty edit of 0.5s before the track.
        let mut mono = Mono::new(Timeline {
            timescale: 48_000,
            empty: 5_000_000,
            skip: 0,
            origin: 0,
        });
        mono.add(48_000, 1, 0, &[1, 2, 3]);
        assert_eq!(mono.start, 24_000);
        assert_eq!(mono.pcm, vec![1, 2, 3]);
    }
}
