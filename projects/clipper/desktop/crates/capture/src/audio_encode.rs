//! AAC encoding with Windows' own encoder (Media Foundation's), one per track, so audio is kept
//! in the replay buffer encoded, as video is: about 1.4 MB a minute per track instead of 23 MB
//! of raw PCM.
//!
//! AAC-LC, 48 kHz stereo, 192 kbps. Each encoded packet is 1024 samples (about 21 ms) and can be
//! decoded on its own, so a clip can start on any of them.

use std::mem::ManuallyDrop;
use std::sync::{Arc, Mutex};

use windows::Win32::Media::MediaFoundation::{
    IMFMediaType, IMFSample, IMFTransform, MF_E_TRANSFORM_NEED_MORE_INPUT,
    MF_MT_AAC_AUDIO_PROFILE_LEVEL_INDICATION, MF_MT_AAC_PAYLOAD_TYPE,
    MF_MT_AUDIO_AVG_BYTES_PER_SECOND, MF_MT_AUDIO_BITS_PER_SAMPLE, MF_MT_AUDIO_BLOCK_ALIGNMENT,
    MF_MT_AUDIO_NUM_CHANNELS, MF_MT_AUDIO_SAMPLES_PER_SECOND, MF_MT_MAJOR_TYPE, MF_MT_SUBTYPE,
    MF_MT_USER_DATA, MFAudioFormat_AAC, MFAudioFormat_PCM, MFCreateMediaType, MFCreateMemoryBuffer,
    MFCreateSample, MFMediaType_Audio, MFT_MESSAGE_COMMAND_DRAIN,
    MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, MFT_MESSAGE_NOTIFY_END_OF_STREAM,
    MFT_MESSAGE_NOTIFY_START_OF_STREAM, MFT_OUTPUT_DATA_BUFFER, MFT_OUTPUT_STREAM_PROVIDES_SAMPLES,
};
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
use windows::core::GUID;

use crate::audio::{AudioSink, BYTES_PER_FRAME, CHANNELS, SAMPLE_RATE};
use crate::d3d::win;
use crate::mix::mixed_frames;
use crate::video::encode::{init_com, start_media_foundation};
use crate::{Packet, ReplayBuffer, Timestamp};

/// Windows' AAC encoder (`CLSID_AACMFTEncoder`).
const AAC_ENCODER: GUID = GUID::from_u128(0x93af0c51_2275_45d2_a35b_f2ba21caed00);
/// The recorder's tracks' bitrate, in bits a second.
pub const BITRATE: u32 = 192_000;
/// Samples (per channel) in an AAC frame.
pub const SAMPLES_PER_PACKET: u32 = 1024;
/// The `AudioSpecificConfig` for AAC-LC at `sample_rate` with `channels`: what an MP4 carries if
/// the encoder doesn't say.
fn default_config(sample_rate: u32, channels: u16) -> Vec<u8> {
    const RATES: [u32; 13] = [
        96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
    ];
    // The encoder only takes 44.1 and 48 kHz.
    let rate = RATES.iter().position(|&r| r == sample_rate).unwrap_or(3) as u16;
    // Object type 2 (AAC-LC, 5 bits), the rate's index (4), the channel configuration (4), then
    // three bits of flags, all 0.
    let bits = (2 << 11) | (rate << 7) | ((channels & 0xf) << 3);
    bits.to_be_bytes().to_vec()
}

pub struct AacEncoder {
    transform: IMFTransform,
    sample_rate: u32,
    channels: u16,
    provides_samples: bool,
    output_buffer_size: u32,
    config: Vec<u8>,
    /// The first input's time: Media Foundation's sample times count from it.
    origin: Option<Timestamp>,
    /// Samples handed in so far, to time the next input from.
    samples_in: u64,
    /// The first packet's time, from the origin, and how many packets have come out: each later
    /// one is a packet's length after the last, counted rather than taken from Media
    /// Foundation, which rounds every one to its 100ns ticks.
    first_packet: Option<i64>,
    packets_out: u64,
    pcm: Vec<u8>,
}

// Media Foundation objects are free-threaded; the encoder is only used from one thread at a time.
unsafe impl Send for AacEncoder {}

fn audio_type(
    subtype: GUID,
    sample_rate: u32,
    channels: u16,
    configure: impl Fn(&IMFMediaType) -> windows::core::Result<()>,
) -> Result<IMFMediaType, String> {
    let t = unsafe { MFCreateMediaType() }.map_err(win("MFCreateMediaType"))?;
    unsafe {
        t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)
            .and_then(|()| t.SetGUID(&MF_MT_SUBTYPE, &subtype))
            .and_then(|()| t.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16))
            .and_then(|()| t.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, sample_rate))
            .and_then(|()| t.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, u32::from(channels)))
    }
    .and_then(|()| configure(&t))
    .map_err(win("couldn't describe the audio"))?;
    Ok(t)
}

/// The `AudioSpecificConfig` from the encoder's output type: what follows the 12 bytes of
/// `HEAACWAVEINFO` in its user data.
fn specific_config(user_data: &[u8]) -> Option<Vec<u8>> {
    (user_data.len() > 12).then(|| user_data[12..].to_vec())
}

/// Stereo `f32` samples as the encoder takes them: 16-bit, clipped.
fn to_pcm16(samples: &[u8], out: &mut Vec<u8>) {
    out.clear();
    for s in samples.as_chunks::<4>().0 {
        let s = f32::from_le_bytes(*s);
        let s = if s.is_finite() {
            s.clamp(-1.0, 1.0)
        } else {
            0.0
        };
        out.extend_from_slice(&((s * 32767.0).round() as i16).to_le_bytes());
    }
}

impl AacEncoder {
    /// The recorder's: 48 kHz stereo at 192 kbps.
    pub fn new() -> Result<Self, String> {
        Self::with_format(SAMPLE_RATE, CHANNELS, BITRATE)
    }

    /// AAC-LC at `bitrate` bits a second, from 16-bit PCM at `sample_rate` (44.1 or 48 kHz) with
    /// `channels` channels. Windows' encoder takes 96 to 192 kbps for stereo, and down to 48 for
    /// mono, in steps of 8 kbps.
    pub fn with_format(sample_rate: u32, channels: u16, bitrate: u32) -> Result<Self, String> {
        init_com();
        start_media_foundation()?;
        let transform: IMFTransform =
            unsafe { CoCreateInstance(&AAC_ENCODER, None, CLSCTX_INPROC_SERVER) }
                .map_err(win("Windows' AAC encoder isn't available"))?;
        let output = audio_type(MFAudioFormat_AAC, sample_rate, channels, |t| unsafe {
            t.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, bitrate / 8)?;
            // Raw AAC frames, no ADTS headers: the MP4 carries the configuration.
            t.SetUINT32(&MF_MT_AAC_PAYLOAD_TYPE, 0)?;
            // AAC profile, level 2.
            t.SetUINT32(&MF_MT_AAC_AUDIO_PROFILE_LEVEL_INDICATION, 0x29)
        })?;
        let input = audio_type(MFAudioFormat_PCM, sample_rate, channels, |t| unsafe {
            let block = 2 * u32::from(channels);
            t.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, block)?;
            t.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, block * sample_rate)
        })?;
        unsafe {
            transform.SetInputType(0, &input, 0).map_err(|e| {
                format!("the AAC encoder won't take {sample_rate} Hz, {channels} channels: {e}")
            })?;
            transform.SetOutputType(0, &output, 0).map_err(|e| {
                format!(
                    "the AAC encoder won't encode {channels} channels at {} kbps: {e}",
                    bitrate / 1000
                )
            })?;
        }
        let config = unsafe { transform.GetOutputCurrentType(0) }
            .ok()
            .and_then(|t| {
                let mut blob = vec![0u8; 64];
                let mut len = 0;
                unsafe { t.GetBlob(&MF_MT_USER_DATA, &mut blob, Some(&mut len)) }.ok()?;
                specific_config(&blob[..len as usize])
            })
            .unwrap_or_else(|| default_config(sample_rate, channels));
        let info =
            unsafe { transform.GetOutputStreamInfo(0) }.map_err(win("output stream info"))?;
        unsafe {
            transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)
                .map_err(win("couldn't start encoding audio"))?;
            transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)
                .map_err(win("couldn't start encoding audio"))?;
        }
        Ok(Self {
            transform,
            sample_rate,
            channels,
            provides_samples: info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES.0 as u32 != 0,
            output_buffer_size: info.cbSize.max(8192),
            config,
            origin: None,
            samples_in: 0,
            first_packet: None,
            packets_out: 0,
            pcm: Vec::new(),
        })
    }

    /// The `AudioSpecificConfig` an MP4 needs to decode the packets.
    pub fn specific_config(&self) -> &[u8] {
        &self.config
    }

    /// Encodes stereo `f32` samples, the first captured at `pts`, and returns the packets that
    /// are done. Audio is taken as continuous: `pts` only matters for the first call.
    pub fn encode(&mut self, pts: Timestamp, samples: &[u8]) -> Result<Vec<Packet>, String> {
        let mut pcm = std::mem::take(&mut self.pcm);
        to_pcm16(samples, &mut pcm);
        let encoded = self.encode_pcm16(pts, &pcm);
        self.pcm = pcm;
        encoded
    }

    /// Encodes interleaved 16-bit samples (little-endian bytes), the first at `pts`, as
    /// [`Self::encode`] does.
    pub fn encode_pcm16(&mut self, pts: Timestamp, pcm: &[u8]) -> Result<Vec<Packet>, String> {
        init_com();
        let origin = *self.origin.get_or_insert(pts);
        let frames = (pcm.len() / (2 * usize::from(self.channels))) as u64;
        if frames == 0 {
            return Ok(Vec::new());
        }
        let sample = unsafe { MFCreateSample() }.map_err(win("MFCreateSample"))?;
        let buffer = unsafe { MFCreateMemoryBuffer(pcm.len() as u32) }
            .map_err(win("MFCreateMemoryBuffer"))?;
        unsafe {
            let mut data = std::ptr::null_mut();
            buffer.Lock(&mut data, None, None).map_err(win("Lock"))?;
            std::ptr::copy_nonoverlapping(pcm.as_ptr(), data, pcm.len());
            buffer.Unlock().map_err(win("Unlock"))?;
            buffer
                .SetCurrentLength(pcm.len() as u32)
                .map_err(win("SetCurrentLength"))?;
            sample.AddBuffer(&buffer).map_err(win("AddBuffer"))?;
            sample
                .SetSampleTime(ticks(self.samples_in, self.sample_rate))
                .map_err(win("SetSampleTime"))?;
            sample
                .SetSampleDuration(ticks(frames, self.sample_rate))
                .map_err(win("SetSampleDuration"))?;
        }
        self.samples_in += frames;
        let mut out = Vec::new();
        self.drain(origin, &mut out)?;
        unsafe { self.transform.ProcessInput(0, &sample, 0) }
            .map_err(win("couldn't encode audio"))?;
        self.drain(origin, &mut out)?;
        Ok(out)
    }

    /// Encodes what's left and returns it. Nothing more can be encoded after.
    pub fn finish(&mut self) -> Result<Vec<Packet>, String> {
        init_com();
        let mut out = Vec::new();
        let Some(origin) = self.origin else {
            return Ok(out);
        };
        unsafe {
            self.transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0)
                .map_err(win("couldn't end the audio"))?;
            self.transform
                .ProcessMessage(MFT_MESSAGE_COMMAND_DRAIN, 0)
                .map_err(win("couldn't drain the audio encoder"))?;
        }
        self.drain(origin, &mut out)?;
        Ok(out)
    }

    /// Takes every packet the encoder has ready.
    fn drain(&mut self, origin: Timestamp, out: &mut Vec<Packet>) -> Result<(), String> {
        loop {
            let sample = if self.provides_samples {
                None
            } else {
                let sample = unsafe { MFCreateSample() }.map_err(win("MFCreateSample"))?;
                let buffer = unsafe { MFCreateMemoryBuffer(self.output_buffer_size) }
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
                Err(e) => return Err(format!("couldn't get encoded audio: {e}")),
                Ok(()) => {}
            }
            if let Some(sample) = sample {
                let mut packet = read_packet(&sample)?;
                let first = *self.first_packet.get_or_insert(packet.pts.0);
                packet.pts = Timestamp(
                    origin.0
                        + first
                        + ticks(
                            self.packets_out * u64::from(SAMPLES_PER_PACKET),
                            self.sample_rate,
                        ),
                );
                self.packets_out += 1;
                out.push(packet);
            }
        }
    }
}

/// `frames` samples' worth of time, in [`Timestamp`] ticks.
fn ticks(frames: u64, sample_rate: u32) -> i64 {
    (u128::from(frames) * Timestamp::TICKS_PER_SECOND as u128 / u128::from(sample_rate)) as i64
}

/// A packet as the encoder made it, timed from the first input.
fn read_packet(sample: &IMFSample) -> Result<Packet, String> {
    let time = unsafe { sample.GetSampleTime() }.map_err(win("sample time"))?;
    let buffer = unsafe { sample.ConvertToContiguousBuffer() }
        .map_err(win("couldn't read encoded audio"))?;
    let (mut data, mut len) = (std::ptr::null_mut(), 0u32);
    unsafe { buffer.Lock(&mut data, None, Some(&mut len)) }
        .map_err(win("couldn't read encoded audio"))?;
    let bytes: Arc<[u8]> = unsafe { std::slice::from_raw_parts(data, len as usize) }.into();
    let _ = unsafe { buffer.Unlock() };
    Ok(Packet {
        pts: Timestamp(time),
        keyframe: true,
        data: bytes,
    })
}

/// An [`AudioSink`] that encodes each source as its own AAC track, into its own replay buffer
/// (in the same order as the sources), and keeps the ones the mix has in another, raw and side by
/// side, for the Mix to be made from when a clip is saved (see [`crate::mix`]). Each source's own
/// track is encoded from what was captured whatever the Mix does with it.
pub struct AacSink {
    encoders: Vec<AacEncoder>,
    buffers: Arc<Mutex<Vec<ReplayBuffer>>>,
    track: Vec<u8>,
    /// The sources mixed (indexes), and where their raw samples go.
    mix: Option<(Vec<usize>, Arc<Mutex<ReplayBuffer>>)>,
}

impl AacSink {
    /// `buffers` has one replay buffer per source; `mix`, if given, the sources to mix and the
    /// buffer for their raw samples.
    pub fn new(
        buffers: Arc<Mutex<Vec<ReplayBuffer>>>,
        mix: Option<(Vec<usize>, Arc<Mutex<ReplayBuffer>>)>,
    ) -> Result<Self, String> {
        let tracks = buffers.lock().unwrap().len();
        Ok(Self {
            encoders: (0..tracks)
                .map(|_| AacEncoder::new())
                .collect::<Result<_, _>>()?,
            buffers,
            track: Vec::new(),
            mix,
        })
    }

    /// Each track's `AudioSpecificConfig`, for the MP4.
    pub fn specific_configs(&self) -> Vec<Vec<u8>> {
        self.encoders
            .iter()
            .map(|e| e.specific_config().to_vec())
            .collect()
    }

    /// Encodes what's left into the buffers.
    pub fn finish(&mut self) -> Result<(), String> {
        for (i, encoder) in self.encoders.iter_mut().enumerate() {
            let packets = encoder.finish()?;
            let mut buffers = self.buffers.lock().unwrap();
            for packet in packets {
                buffers[i].push(packet);
            }
        }
        Ok(())
    }
}

/// Source `track`'s frames from an interleaved stream of `tracks` sources.
fn deinterleave(interleaved: &[u8], tracks: usize, track: usize, out: &mut Vec<u8>) {
    out.clear();
    for frame in interleaved.chunks_exact(BYTES_PER_FRAME * tracks) {
        out.extend_from_slice(&frame[track * BYTES_PER_FRAME..(track + 1) * BYTES_PER_FRAME]);
    }
}

impl AudioSink for AacSink {
    fn write(&mut self, pts: Timestamp, interleaved: &[u8]) -> Result<(), String> {
        let tracks = self.encoders.len();
        if let Some((mixed, buffer)) = &self.mix {
            let frames = mixed_frames(interleaved, tracks, mixed);
            buffer.lock().unwrap().push(Packet {
                pts,
                // Raw audio: a clip can start anywhere.
                keyframe: true,
                data: Arc::from(frames),
            });
        }
        for (i, encoder) in self.encoders.iter_mut().enumerate() {
            deinterleave(interleaved, tracks, i, &mut self.track);
            let packets = encoder.encode(pts, &self.track)?;
            let mut buffers = self.buffers.lock().unwrap();
            for packet in packets {
                buffers[i].push(packet);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn describes_the_format_it_was_asked_for() {
        assert_eq!(default_config(48_000, 2), [0x11, 0x90]);
        assert_eq!(default_config(48_000, 1), [0x11, 0x88]);
        assert_eq!(default_config(44_100, 1), [0x12, 0x08]);
    }

    fn frame(l: f32, r: f32) -> Vec<u8> {
        [l.to_le_bytes(), r.to_le_bytes()].concat()
    }

    #[test]
    fn splits_out_one_track() {
        let interleaved = [
            frame(0.1, 0.2),
            frame(0.3, 0.4),
            frame(0.5, 0.6),
            frame(0.7, 0.8),
        ]
        .concat();
        let mut out = Vec::new();
        deinterleave(&interleaved, 2, 1, &mut out);
        assert_eq!(out, [frame(0.3, 0.4), frame(0.7, 0.8)].concat());
    }

    #[test]
    fn converts_to_16_bit_clipping_whats_too_loud() {
        let mut out = Vec::new();
        to_pcm16(&[frame(1.0, -0.5), frame(2.0, f32::NAN)].concat(), &mut out);
        let samples: Vec<i16> = out
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| i16::from_le_bytes(*b))
            .collect();
        assert_eq!(samples, [32767, -16384, 32767, 0]);
    }

    #[test]
    fn reads_the_config_after_the_wave_header() {
        let mut user_data = vec![0u8; 12];
        user_data.extend_from_slice(&[0x11, 0x90]);
        assert_eq!(specific_config(&user_data), Some(vec![0x11, 0x90]));
        assert_eq!(specific_config(&[0; 12]), None);
    }

    #[test]
    fn encodes_a_second_of_audio_into_packets() {
        let mut encoder = AacEncoder::new().unwrap();
        let tone: Vec<u8> = (0..SAMPLE_RATE)
            .flat_map(|i| {
                let s = (i as f32 * 440.0 * std::f32::consts::TAU / SAMPLE_RATE as f32).sin() / 4.0;
                frame(s, s)
            })
            .collect();
        let start = Timestamp(1_000_000_000);
        let mut packets = Vec::new();
        // In 10ms pieces, as audio capture hands them over.
        for (i, piece) in tone.chunks(480 * BYTES_PER_FRAME).enumerate() {
            let pts = Timestamp(start.0 + i as i64 * 100_000);
            packets.extend(encoder.encode(pts, piece).unwrap());
        }
        packets.extend(encoder.finish().unwrap());
        assert_eq!(
            encoder.specific_config(),
            default_config(SAMPLE_RATE, CHANNELS)
        );
        // A second is 46.875 packets of 1024 samples.
        assert!((46..=49).contains(&packets.len()), "{}", packets.len());
        // Timed from the first input, a packet's length apart, without rounding adding up.
        assert_eq!(packets[0].pts, start);
        for (n, packet) in packets.iter().enumerate() {
            assert_eq!(
                packet.pts.0 - start.0,
                ticks(n as u64 * u64::from(SAMPLES_PER_PACKET), SAMPLE_RATE)
            );
        }
        assert!(packets.iter().all(|p| !p.data.is_empty()));
    }

    #[test]
    fn encodes_each_track_the_same_whatever_the_mix_keeps() {
        // A second of two sources, a game and a microphone, in 10ms pieces.
        let interleaved: Vec<u8> = (0..SAMPLE_RATE)
            .flat_map(|i| {
                let t = i as f32 * std::f32::consts::TAU / SAMPLE_RATE as f32;
                let (game, mic) = ((t * 440.0).sin() / 2.0, (t * 1000.0).sin() / 100.0);
                [frame(game, game), frame(mic, mic)].concat()
            })
            .collect();
        let run = |mix: Option<(Vec<usize>, Arc<Mutex<ReplayBuffer>>)>| {
            let buffers = Arc::new(Mutex::new(vec![
                ReplayBuffer::new(std::time::Duration::from_secs(10)),
                ReplayBuffer::new(std::time::Duration::from_secs(10)),
            ]));
            let mut sink = AacSink::new(buffers.clone(), mix).unwrap();
            for (i, piece) in interleaved.chunks(480 * 2 * BYTES_PER_FRAME).enumerate() {
                sink.write(Timestamp(1_000_000_000 + i as i64 * 100_000), piece)
                    .unwrap();
            }
            sink.finish().unwrap();
            let buffers = buffers.lock().unwrap();
            buffers
                .iter()
                .map(|b| {
                    b.last(std::time::Duration::from_secs(10))
                        .iter()
                        .map(|p| (p.pts, p.data.to_vec()))
                        .collect::<Vec<_>>()
                })
                .collect::<Vec<_>>()
        };
        let mix = Arc::new(Mutex::new(ReplayBuffer::new(
            std::time::Duration::from_secs(10),
        )));
        let with_mix = run(Some((vec![0, 1], mix.clone())));
        assert_eq!(with_mix, run(None));
        assert!(with_mix.iter().all(|track| !track.is_empty()));
        // The mix keeps both sources' raw samples, as they were captured.
        let kept: Vec<u8> = mix
            .lock()
            .unwrap()
            .last(std::time::Duration::from_secs(10))
            .iter()
            .flat_map(|p| p.data.to_vec())
            .collect();
        assert_eq!(kept, interleaved);
    }
}
