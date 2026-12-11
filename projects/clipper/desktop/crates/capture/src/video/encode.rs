//! H.264 encoding on the GPU, with the hardware encoder Media Foundation offers for the adapter
//! frames are on (NVIDIA's, AMD's or Intel's). Frames go in as NV12 textures and never leave the
//! GPU.
//!
//! Settings: High profile, constant bitrate, no B-frames (so frames come out in the order they
//! went in, with no reordering for the MP4 to describe), low-latency mode, and a keyframe at least
//! every second of capture time, so a clip can start within a second of where it's asked to.
//! Frames carry their own timestamps (variable frame rate); the frame rate given is a hint.

use std::collections::VecDeque;
use std::mem::ManuallyDrop;
use std::sync::Once;
use std::time::Duration;

use windows::Win32::Foundation::E_UNEXPECTED;
use windows::Win32::Graphics::Direct3D11::{D3D11_TEXTURE2D_DESC, ID3D11Texture2D};
use windows::Win32::Media::MediaFoundation::{
    CODECAPI_AVEncCommonMeanBitRate, CODECAPI_AVEncCommonRateControlMode,
    CODECAPI_AVEncMPVDefaultBPictureCount, CODECAPI_AVEncMPVGOPSize,
    CODECAPI_AVEncVideoForceKeyFrame, CODECAPI_AVLowLatencyMode, ICodecAPI, IMFActivate,
    IMFAttributes, IMFDXGIDeviceManager, IMFMediaEventGenerator, IMFMediaType, IMFSample,
    IMFTransform, MEError, METransformDrainComplete, METransformHaveOutput, METransformMarker,
    METransformNeedInput, MF_E_NO_EVENTS_AVAILABLE, MF_E_TRANSFORM_STREAM_CHANGE,
    MF_EVENT_FLAG_NO_WAIT, MF_EVENT_TYPE, MF_MT_AVG_BITRATE, MF_MT_FRAME_RATE, MF_MT_FRAME_SIZE,
    MF_MT_INTERLACE_MODE, MF_MT_MAJOR_TYPE, MF_MT_MPEG2_PROFILE, MF_MT_PIXEL_ASPECT_RATIO,
    MF_MT_SUBTYPE, MF_MT_TRANSFER_FUNCTION, MF_MT_VIDEO_NOMINAL_RANGE, MF_MT_VIDEO_PRIMARIES,
    MF_MT_YUV_MATRIX, MF_TRANSFORM_ASYNC_UNLOCK, MF_VERSION, MFCreateAttributes,
    MFCreateDXGIDeviceManager, MFCreateDXGISurfaceBuffer, MFCreateMediaType, MFCreateMemoryBuffer,
    MFCreateSample, MFMediaType_Video, MFNominalRange_16_235, MFSTARTUP_FULL,
    MFSampleExtension_CleanPoint, MFStartup, MFT_CATEGORY_VIDEO_ENCODER, MFT_ENUM_ADAPTER_LUID,
    MFT_ENUM_FLAG_HARDWARE, MFT_ENUM_FLAG_SORTANDFILTER, MFT_FRIENDLY_NAME_Attribute,
    MFT_MESSAGE_COMMAND_DRAIN, MFT_MESSAGE_NOTIFY_BEGIN_STREAMING,
    MFT_MESSAGE_NOTIFY_END_OF_STREAM, MFT_MESSAGE_NOTIFY_START_OF_STREAM,
    MFT_MESSAGE_SET_D3D_MANAGER, MFT_OUTPUT_DATA_BUFFER, MFT_OUTPUT_STREAM_PROVIDES_SAMPLES,
    MFT_REGISTER_TYPE_INFO, MFTEnum2, MFVideoFormat_H264, MFVideoFormat_NV12,
    MFVideoInterlace_Progressive, MFVideoPrimaries_BT709, MFVideoTransFunc_709,
    MFVideoTransferMatrix_BT709, eAVEncCommonRateControlMode_CBR, eAVEncH264VProfile_High,
};
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx, CoTaskMemFree};
use windows::Win32::System::Variant::{VARIANT, VT_BOOL, VT_UI4};
use windows::core::{Interface, PWSTR};

use crate::Timestamp;
use crate::d3d::{Gpu, win};

/// One encoded frame: an H.264 access unit, Annex B (start codes), parameter sets included on
/// keyframes.
#[derive(Clone, Debug)]
pub struct EncodedFrame {
    pub pts: Timestamp,
    pub keyframe: bool,
    pub data: Vec<u8>,
}

#[derive(Clone, Debug)]
pub struct EncoderConfig {
    pub size: (u32, u32),
    /// The highest frame rate: a hint for rate control.
    pub fps: u32,
    pub bitrate: u32,
    /// The most capture time between keyframes.
    pub keyframe_interval: Duration,
}

/// Something that turns NV12 textures into H.264. Media Foundation's for now; NVENC could be
/// another.
pub trait VideoEncoder {
    /// Encodes `texture` (NV12, the configured size) as the frame at `pts`. Returns whatever
    /// frames have come out since the last call: encoding runs behind, so not necessarily this
    /// one yet.
    fn encode(
        &mut self,
        texture: &ID3D11Texture2D,
        pts: Timestamp,
    ) -> Result<Vec<EncodedFrame>, String>;
    /// Encodes what's still in flight and returns it. Nothing more can be encoded after.
    fn finish(&mut self) -> Result<Vec<EncodedFrame>, String>;
    /// What's encoding, e.g. "NVIDIA H.264 Encoder MFT".
    fn name(&self) -> &str;
}

fn variant_u32(value: u32) -> VARIANT {
    let mut v = VARIANT::default();
    unsafe {
        let inner = &mut *v.Anonymous.Anonymous;
        inner.vt = VT_UI4;
        inner.Anonymous.ulVal = value;
    }
    v
}

fn variant_bool(value: bool) -> VARIANT {
    let mut v = VARIANT::default();
    unsafe {
        let inner = &mut *v.Anonymous.Anonymous;
        inner.vt = VT_BOOL;
        inner.Anonymous.boolVal =
            windows::Win32::Foundation::VARIANT_BOOL(if value { -1 } else { 0 });
    }
    v
}

/// The keyframe interval in frames at the highest frame rate, at least 1.
fn gop_size(config: &EncoderConfig) -> u32 {
    ((config.keyframe_interval.as_secs_f64() * f64::from(config.fps)) as u32).max(1)
}

/// Two 32-bit values packed into one attribute, as `MF_MT_FRAME_SIZE` and the like are.
fn pack(high: u32, low: u32) -> u64 {
    (u64::from(high) << 32) | u64::from(low)
}

/// Media Foundation needs COM on every thread that calls it, and the encoder can move between
/// threads, so each call into it makes sure of this thread first. Already initialized (either
/// way) is fine.
pub(crate) fn init_com() {
    thread_local!(static DONE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) });
    DONE.with(|done| {
        if !done.get() {
            let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            done.set(true);
        }
    });
}

pub(crate) fn start_media_foundation() -> Result<(), String> {
    static START: Once = Once::new();
    static mut RESULT: Option<String> = None;
    init_com();
    START.call_once(|| unsafe {
        if let Err(e) = MFStartup(MF_VERSION, MFSTARTUP_FULL) {
            RESULT = Some(format!("couldn't start Media Foundation: {e}"));
        }
    });
    // Written once, inside call_once, before any read.
    match unsafe { (*std::ptr::addr_of!(RESULT)).clone() } {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// The hardware H.264 encoders for the adapter `gpu` is on, best first.
fn encoders(gpu: &Gpu) -> Result<Vec<IMFActivate>, String> {
    let input = MFT_REGISTER_TYPE_INFO {
        guidMajorType: MFMediaType_Video,
        guidSubtype: MFVideoFormat_NV12,
    };
    let output = MFT_REGISTER_TYPE_INFO {
        guidMajorType: MFMediaType_Video,
        guidSubtype: MFVideoFormat_H264,
    };
    let mut attributes: Option<IMFAttributes> = None;
    unsafe { MFCreateAttributes(&mut attributes, 1) }.map_err(win("MFCreateAttributes"))?;
    let attributes = attributes.ok_or("no attributes")?;
    let luid = gpu.luid;
    let luid_bytes: Vec<u8> = luid
        .LowPart
        .to_le_bytes()
        .into_iter()
        .chain(luid.HighPart.to_le_bytes())
        .collect();
    unsafe { attributes.SetBlob(&MFT_ENUM_ADAPTER_LUID, &luid_bytes) }
        .map_err(win("MFT_ENUM_ADAPTER_LUID"))?;

    let (mut list, mut count) = (std::ptr::null_mut(), 0u32);
    unsafe {
        MFTEnum2(
            MFT_CATEGORY_VIDEO_ENCODER,
            MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_SORTANDFILTER,
            Some(&input),
            Some(&output),
            &attributes,
            &mut list,
            &mut count,
        )
    }
    .map_err(win("couldn't list H.264 encoders"))?;
    let mut found = Vec::new();
    if !list.is_null() {
        for i in 0..count as usize {
            // Each entry is owned by the list; take it out before the list is freed.
            if let Some(activate) = unsafe { std::ptr::read(list.add(i)) } {
                found.push(activate);
            }
        }
        unsafe { CoTaskMemFree(Some(list as *const _)) };
    }
    Ok(found)
}

fn friendly_name(activate: &IMFActivate) -> String {
    let (mut name, mut len) = (PWSTR::null(), 0);
    if unsafe { activate.GetAllocatedString(&MFT_FRIENDLY_NAME_Attribute, &mut name, &mut len) }
        .is_err()
    {
        return "H.264 encoder".into();
    }
    let text = unsafe { name.to_string() }.unwrap_or_default();
    unsafe { CoTaskMemFree(Some(name.0 as *const _)) };
    text
}

/// How many recent encoder steps [`MfEncoder`] remembers, to log when it fails.
const HISTORY: usize = 32;

/// What's known about an input texture, logged when it changes: (width, height, DXGI format,
/// bind flags, misc flags).
type InputDesc = (u32, u32, i32, u32, u32);

fn event_name(kind: MF_EVENT_TYPE) -> String {
    match kind {
        k if k == METransformNeedInput => "need-input".into(),
        k if k == METransformHaveOutput => "have-output".into(),
        k if k == METransformDrainComplete => "drain-complete".into(),
        k if k == METransformMarker => "marker".into(),
        k if k == MEError => "error".into(),
        k => format!("event {}", k.0),
    }
}

pub struct MfEncoder {
    transform: IMFTransform,
    events: IMFMediaEventGenerator,
    codec: ICodecAPI,
    /// Kept alive for the encoder, which uses the device through it.
    _manager: IMFDXGIDeviceManager,
    name: String,
    config: EncoderConfig,
    /// Whether the encoder allocates its own output samples (hardware ones do).
    provides_samples: bool,
    output_buffer_size: u32,
    /// The first frame's time: Media Foundation's sample times count from it.
    origin: Option<Timestamp>,
    last_keyframe_forced: Option<Timestamp>,
    /// How many frames the encoder has asked for and not been given.
    wants: u32,
    drained: bool,
    /// Frames given to the encoder and taken out of it, for the logs.
    frames_in: u64,
    frames_out: u64,
    /// The last few things the encoder did, logged if it fails.
    history: VecDeque<String>,
    /// The last input texture's description, to log when it changes.
    input_desc: Option<InputDesc>,
}

// Media Foundation objects are free-threaded; the encoder is only used from one thread at a time.
unsafe impl Send for MfEncoder {}

impl MfEncoder {
    pub fn new(gpu: &Gpu, config: EncoderConfig) -> Result<Self, String> {
        start_media_foundation()?;
        let activate = encoders(gpu)?
            .into_iter()
            .next()
            .ok_or_else(|| format!("{} has no hardware H.264 encoder", gpu.adapter))?;
        let name = friendly_name(&activate);
        let transform: IMFTransform = unsafe { activate.ActivateObject() }
            .map_err(win("couldn't start the H.264 encoder"))?;
        // Hardware encoders are asynchronous, and refuse to work until told they may be.
        let attributes = unsafe { transform.GetAttributes() }.map_err(win("encoder attributes"))?;
        unsafe { attributes.SetUINT32(&MF_TRANSFORM_ASYNC_UNLOCK, 1) }
            .map_err(win("couldn't unlock the encoder"))?;
        let events: IMFMediaEventGenerator = transform
            .cast()
            .map_err(win("the encoder sends no events"))?;
        let codec: ICodecAPI = transform
            .cast()
            .map_err(win("the encoder takes no settings"))?;

        let (mut token, mut manager) = (0u32, None);
        unsafe { MFCreateDXGIDeviceManager(&mut token, &mut manager) }
            .map_err(win("MFCreateDXGIDeviceManager"))?;
        let manager: IMFDXGIDeviceManager = manager.ok_or("no device manager")?;
        unsafe { manager.ResetDevice(&gpu.device, token) }
            .map_err(win("couldn't give the encoder the device"))?;
        unsafe { transform.ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, manager.as_raw() as usize) }
            .map_err(win("the encoder can't use the device"))?;

        // Rate control before the output type, which some encoders lock it in with.
        unsafe {
            codec
                .SetValue(
                    &CODECAPI_AVEncCommonRateControlMode,
                    &variant_u32(eAVEncCommonRateControlMode_CBR.0 as u32),
                )
                .map_err(win("couldn't set constant bitrate"))?;
            codec
                .SetValue(
                    &CODECAPI_AVEncCommonMeanBitRate,
                    &variant_u32(config.bitrate),
                )
                .map_err(win("couldn't set the bitrate"))?;
            // Not every encoder takes these; it works without them, just less well.
            let _ = codec.SetValue(&CODECAPI_AVLowLatencyMode, &variant_bool(true));
            let _ = codec.SetValue(&CODECAPI_AVEncMPVDefaultBPictureCount, &variant_u32(0));
            // A backstop for encoders that can't force keyframes (see encode): the interval in
            // frames at the highest frame rate. Slower stretches (a window drawing below it, with
            // repeats only after 1.5 frames) stretch it by up to half again.
            let _ = codec.SetValue(&CODECAPI_AVEncMPVGOPSize, &variant_u32(gop_size(&config)));
        }

        let output = video_type(&config, MFVideoFormat_H264)?;
        unsafe {
            output
                .SetUINT32(&MF_MT_AVG_BITRATE, config.bitrate)
                .map_err(win("bitrate"))?;
            output
                .SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High.0 as u32)
                .map_err(win("profile"))?;
            transform
                .SetOutputType(0, &output, 0)
                .map_err(win("the encoder won't encode H.264 at this size"))?;
        }
        let input = input_type(&transform, &config)?;
        unsafe { transform.SetInputType(0, &input, 0) }
            .map_err(win("the encoder won't take NV12 at this size"))?;

        let info =
            unsafe { transform.GetOutputStreamInfo(0) }.map_err(win("output stream info"))?;
        unsafe {
            transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)
                .map_err(win("couldn't start encoding"))?;
            transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)
                .map_err(win("couldn't start encoding"))?;
        }
        Ok(Self {
            transform,
            events,
            codec,
            _manager: manager,
            name,
            config,
            provides_samples: info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES.0 as u32 != 0,
            output_buffer_size: info.cbSize.max(1 << 20),
            origin: None,
            last_keyframe_forced: None,
            wants: 0,
            drained: false,
            frames_in: 0,
            frames_out: 0,
            history: VecDeque::with_capacity(HISTORY),
            input_desc: None,
        })
    }

    /// Remembers `step` for the logs if the encoder fails.
    fn note(&mut self, step: impl Into<String>) {
        if self.history.len() == HISTORY {
            self.history.pop_front();
        }
        self.history.push_back(step.into());
    }

    /// Logs what led up to a failure: the encoder's state and its last few steps.
    fn log_failure(&self, error: &str) {
        tracing::warn!(
            encoder = %self.name,
            error,
            size = ?self.config.size,
            fps = self.config.fps,
            provides_samples = self.provides_samples,
            frames_in = self.frames_in,
            frames_out = self.frames_out,
            wants = self.wants,
            input = ?self.input_desc,
            history = %self.history.iter().cloned().collect::<Vec<_>>().join(", "),
            "the encoder failed"
        );
    }

    /// Handles the encoder's next event: blocking until there is one if `wait`, else returning
    /// `false` when there's none.
    fn pump(&mut self, wait: bool, out: &mut Vec<EncodedFrame>) -> Result<bool, String> {
        let flags = if wait {
            Default::default()
        } else {
            MF_EVENT_FLAG_NO_WAIT
        };
        let event = match unsafe { self.events.GetEvent(flags) } {
            Ok(event) => event,
            Err(e) if e.code() == MF_E_NO_EVENTS_AVAILABLE => return Ok(false),
            Err(e) => return Err(format!("the encoder stopped: {e}")),
        };
        let kind = MF_EVENT_TYPE(unsafe { event.GetType() }.map_err(win("event type"))? as i32);
        let status = unsafe { event.GetStatus() }.map_err(win("event status"))?;
        self.note(if status.is_ok() {
            event_name(kind)
        } else {
            format!("{} ({status})", event_name(kind))
        });
        tracing::trace!(event = %event_name(kind), %status, wants = self.wants, "encoder event");
        // The encoder reports what went wrong on the event: neither failed event can be acted on.
        if kind == MEError || status.is_err() {
            let error = format!(
                "the encoder sent {} with {}",
                event_name(kind),
                windows::core::Error::from(status)
            );
            self.log_failure(&error);
            return Err(error);
        }
        if kind == METransformNeedInput {
            self.wants += 1;
        } else if kind == METransformHaveOutput {
            self.take_output(out)?;
        } else if kind == METransformDrainComplete {
            self.drained = true;
        }
        Ok(true)
    }

    fn take_output(&mut self, out: &mut Vec<EncodedFrame>) -> Result<(), String> {
        // A format change is followed by asking again: the event that said there's a frame was
        // used up by the first try, and the encoder won't send it again.
        for attempt in 0..4 {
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
                // The encoder settled its output format (e.g. its exact stride): take it as
                // offered, then ask for the frame again.
                Err(e) if e.code() == MF_E_TRANSFORM_STREAM_CHANGE => {
                    let offered = unsafe { self.transform.GetOutputAvailableType(0, 0) }
                        .map_err(win("the encoder's new output type"))?;
                    let size = unsafe { offered.GetUINT64(&MF_MT_FRAME_SIZE) }
                        .map(|v| ((v >> 32) as u32, v as u32))
                        .ok();
                    tracing::debug!(
                        encoder = %self.name,
                        attempt,
                        frames_in = self.frames_in,
                        frames_out = self.frames_out,
                        ?size,
                        "the encoder changed its output format"
                    );
                    self.note(format!("stream-change (attempt {attempt})"));
                    unsafe { self.transform.SetOutputType(0, &offered, 0) }
                        .map_err(win("couldn't take the encoder's new output type"))?;
                    continue;
                }
                // Asked again after a format change, but this encoder sends another
                // have-output event for the frame rather than keeping it for the asking: take it
                // then. (Asynchronous encoders fail like this when nothing's ready.)
                Err(e) if attempt > 0 && e.code() == E_UNEXPECTED => {
                    tracing::debug!(
                        encoder = %self.name,
                        "no frame right after the format change; waiting for the encoder's next"
                    );
                    self.note("waiting after stream-change");
                    return Ok(());
                }
                Err(e) => {
                    let error = format!("couldn't get an encoded frame: {e}");
                    self.note(format!(
                        "ProcessOutput failed (attempt {attempt}, status {status:#x}, \
                         buffer status {:#x})",
                        buffer.dwStatus
                    ));
                    self.log_failure(&error);
                    return Err(error);
                }
                Ok(()) => {}
            }
            if let Some(sample) = sample {
                let frame = self.read_sample(&sample)?;
                self.frames_out += 1;
                self.note(format!(
                    "output {}{}",
                    frame.data.len(),
                    if frame.keyframe { " key" } else { "" }
                ));
                out.push(frame);
            } else {
                self.note("output (no sample)");
            }
            return Ok(());
        }
        Err("the encoder kept changing its output format".into())
    }

    fn read_sample(&self, sample: &IMFSample) -> Result<EncodedFrame, String> {
        let time = unsafe { sample.GetSampleTime() }.map_err(win("sample time"))?;
        let clean_point = unsafe { sample.GetUINT32(&MFSampleExtension_CleanPoint) }
            .map(|v| v != 0)
            .unwrap_or(false);
        let buffer = unsafe { sample.ConvertToContiguousBuffer() }
            .map_err(win("couldn't read an encoded frame"))?;
        let (mut data, mut len) = (std::ptr::null_mut(), 0u32);
        unsafe { buffer.Lock(&mut data, None, Some(&mut len)) }
            .map_err(win("couldn't read an encoded frame"))?;
        let bytes = unsafe { std::slice::from_raw_parts(data, len as usize) }.to_vec();
        let _ = unsafe { buffer.Unlock() };
        let origin = self.origin.unwrap_or_default();
        Ok(EncodedFrame {
            pts: Timestamp(origin.0 + time),
            // Some encoders don't mark keyframes; an IDR picture is one either way.
            keyframe: clean_point || crate::video::h264::has_idr(&bytes),
            data: bytes,
        })
    }
}

fn video_type(
    config: &EncoderConfig,
    subtype: windows::core::GUID,
) -> Result<IMFMediaType, String> {
    let t = unsafe { MFCreateMediaType() }.map_err(win("MFCreateMediaType"))?;
    unsafe {
        t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)
            .and_then(|()| t.SetGUID(&MF_MT_SUBTYPE, &subtype))
            .and_then(|()| t.SetUINT64(&MF_MT_FRAME_SIZE, pack(config.size.0, config.size.1)))
            .and_then(|()| t.SetUINT64(&MF_MT_FRAME_RATE, pack(config.fps, 1)))
            .and_then(|()| t.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pack(1, 1)))
            .and_then(|()| {
                t.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)
            })
            // BT.709, studio range: what crate::video::convert produces.
            .and_then(|()| t.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32))
            .and_then(|()| t.SetUINT32(&MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709.0 as u32))
            .and_then(|()| t.SetUINT32(&MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709.0 as u32))
            .and_then(|()| t.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32))
    }
    .map_err(win("couldn't describe the video"))?;
    Ok(t)
}

/// The encoder's own NV12 input type (it may want attributes of its own on it), at our size.
fn input_type(transform: &IMFTransform, config: &EncoderConfig) -> Result<IMFMediaType, String> {
    for i in 0.. {
        let Ok(offered) = (unsafe { transform.GetInputAvailableType(0, i) }) else {
            break;
        };
        if unsafe { offered.GetGUID(&MF_MT_SUBTYPE) }.ok() == Some(MFVideoFormat_NV12) {
            unsafe {
                offered
                    .SetUINT64(&MF_MT_FRAME_SIZE, pack(config.size.0, config.size.1))
                    .and_then(|()| offered.SetUINT64(&MF_MT_FRAME_RATE, pack(config.fps, 1)))
            }
            .map_err(win("couldn't describe the input"))?;
            return Ok(offered);
        }
    }
    video_type(config, MFVideoFormat_NV12)
}

impl VideoEncoder for MfEncoder {
    fn encode(
        &mut self,
        texture: &ID3D11Texture2D,
        pts: Timestamp,
    ) -> Result<Vec<EncodedFrame>, String> {
        init_com();
        let mut out = Vec::new();
        let origin = *self.origin.get_or_insert(pts);
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { texture.GetDesc(&mut desc) };
        let input = (
            desc.Width,
            desc.Height,
            desc.Format.0,
            desc.BindFlags,
            desc.MiscFlags,
        );
        if self.input_desc != Some(input) {
            tracing::debug!(
                encoder = %self.name,
                size = ?(desc.Width, desc.Height),
                format = desc.Format.0,
                bind_flags = format_args!("{:#x}", desc.BindFlags),
                misc_flags = format_args!("{:#x}", desc.MiscFlags),
                expected = ?self.config.size,
                frames_in = self.frames_in,
                "encoder input"
            );
            self.input_desc = Some(input);
        }
        while self.wants == 0 {
            self.pump(true, &mut out)?;
        }
        let due = self
            .last_keyframe_forced
            .is_none_or(|last| pts.since(last) >= self.config.keyframe_interval);
        if due {
            // Ignored by encoders that can't; the GOP size is the backstop then.
            let _ = unsafe {
                self.codec
                    .SetValue(&CODECAPI_AVEncVideoForceKeyFrame, &variant_u32(1))
            };
            self.last_keyframe_forced = Some(pts);
        }
        let sample = unsafe { MFCreateSample() }.map_err(win("MFCreateSample"))?;
        let buffer = unsafe { MFCreateDXGISurfaceBuffer(&ID3D11Texture2D::IID, texture, 0, false) }
            .map_err(win("couldn't wrap a frame for the encoder"))?;
        unsafe {
            sample.AddBuffer(&buffer).map_err(win("AddBuffer"))?;
            sample
                .SetSampleTime(pts.0 - origin.0)
                .map_err(win("SetSampleTime"))?;
            sample
                .SetSampleDuration(Timestamp::TICKS_PER_SECOND / i64::from(self.config.fps.max(1)))
                .map_err(win("SetSampleDuration"))?;
            self.transform.ProcessInput(0, &sample, 0).map_err(|e| {
                let error = format!("couldn't encode a frame: {e}");
                self.log_failure(&error);
                error
            })?;
        }
        self.wants -= 1;
        self.frames_in += 1;
        self.note(format!("input {}", (pts.0 - origin.0) / 10_000));
        while self.pump(false, &mut out)? {}
        Ok(out)
    }

    fn finish(&mut self) -> Result<Vec<EncodedFrame>, String> {
        init_com();
        let mut out = Vec::new();
        unsafe {
            self.transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0)
                .map_err(win("couldn't end the stream"))?;
            self.transform
                .ProcessMessage(MFT_MESSAGE_COMMAND_DRAIN, 0)
                .map_err(win("couldn't drain the encoder"))?;
        }
        while !self.drained {
            self.pump(true, &mut out)?;
        }
        Ok(out)
    }

    fn name(&self) -> &str {
        &self.name
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn falls_back_to_a_gop_of_the_keyframe_interval() {
        let config = |fps, ms| EncoderConfig {
            size: (2, 2),
            fps,
            bitrate: 1,
            keyframe_interval: Duration::from_millis(ms),
        };
        assert_eq!(gop_size(&config(60, 1000)), 60);
        assert_eq!(gop_size(&config(30, 500)), 15);
        assert_eq!(gop_size(&config(60, 0)), 1);
    }

    #[test]
    fn packs_two_values_into_an_attribute() {
        assert_eq!(pack(1920, 1080), 0x0000_0780_0000_0438);
        assert_eq!(pack(60, 1), (60 << 32) | 1);
    }
}
