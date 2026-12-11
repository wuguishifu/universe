//! The proxy's video: the original decoded on the GPU (Media Foundation's H.264 decoder with
//! DXVA, or in software where the GPU can't), scaled down on the GPU's video processor, and
//! encoded in software with Windows' own H.264 encoder, so every PC makes the same proxy whatever
//! its GPU (hardware encoders differ: see crate::video::encode).

use std::mem::ManuallyDrop;

use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Direct3D11::{
    D3D11_BIND_RENDER_TARGET, D3D11_CPU_ACCESS_READ, D3D11_MAP_READ, D3D11_MAPPED_SUBRESOURCE,
    D3D11_TEX2D_VPIV, D3D11_TEX2D_VPOV, D3D11_TEXTURE2D_DESC, D3D11_USAGE_DEFAULT,
    D3D11_USAGE_STAGING, D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE, D3D11_VIDEO_PROCESSOR_CONTENT_DESC,
    D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC, D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0,
    D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC, D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0,
    D3D11_VIDEO_PROCESSOR_STREAM, D3D11_VIDEO_USAGE_PLAYBACK_NORMAL,
    D3D11_VPIV_DIMENSION_TEXTURE2D, D3D11_VPOV_DIMENSION_TEXTURE2D, ID3D11Texture2D,
    ID3D11VideoContext1, ID3D11VideoDevice, ID3D11VideoProcessor, ID3D11VideoProcessorEnumerator,
    ID3D11VideoProcessorOutputView,
};
use windows::Win32::Graphics::Dxgi::Common::{
    DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709, DXGI_COLOR_SPACE_TYPE,
    DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709, DXGI_FORMAT, DXGI_FORMAT_B8G8R8A8_UNORM,
    DXGI_FORMAT_NV12, DXGI_RATIONAL, DXGI_SAMPLE_DESC,
};
use windows::Win32::Media::MediaFoundation::{
    CLSID_MSH264DecoderMFT, CLSID_MSH264EncoderMFT, CODECAPI_AVDecNumWorkerThreads,
    CODECAPI_AVEncCommonBufferSize, CODECAPI_AVEncCommonMaxBitRate,
    CODECAPI_AVEncCommonMeanBitRate, CODECAPI_AVEncCommonRateControlMode,
    CODECAPI_AVEncMPVDefaultBPictureCount, CODECAPI_AVEncMPVGOPSize,
    CODECAPI_AVEncNumWorkerThreads, ICodecAPI, IMF2DBuffer, IMFDXGIBuffer, IMFDXGIDeviceManager,
    IMFMediaType, IMFSample, IMFTransform, MF_E_NOTACCEPTING, MF_E_TRANSFORM_NEED_MORE_INPUT,
    MF_E_TRANSFORM_STREAM_CHANGE, MF_MT_AVG_BITRATE, MF_MT_DEFAULT_STRIDE, MF_MT_FRAME_RATE,
    MF_MT_FRAME_SIZE, MF_MT_INTERLACE_MODE, MF_MT_MAJOR_TYPE, MF_MT_MINIMUM_DISPLAY_APERTURE,
    MF_MT_MPEG_SEQUENCE_HEADER, MF_MT_MPEG2_PROFILE, MF_MT_PIXEL_ASPECT_RATIO, MF_MT_SUBTYPE,
    MF_MT_TRANSFER_FUNCTION, MF_MT_VIDEO_NOMINAL_RANGE, MF_MT_VIDEO_PRIMARIES, MF_MT_YUV_MATRIX,
    MFCreateDXGIDeviceManager, MFCreateMediaType, MFCreateMemoryBuffer, MFCreateSample,
    MFMediaType_Video, MFNominalRange_16_235, MFSampleExtension_CleanPoint,
    MFT_MESSAGE_COMMAND_DRAIN, MFT_MESSAGE_NOTIFY_BEGIN_STREAMING,
    MFT_MESSAGE_NOTIFY_END_OF_STREAM, MFT_MESSAGE_NOTIFY_START_OF_STREAM,
    MFT_MESSAGE_SET_D3D_MANAGER, MFT_OUTPUT_DATA_BUFFER, MFT_OUTPUT_STREAM_PROVIDES_SAMPLES,
    MFVideoArea, MFVideoFormat_H264, MFVideoFormat_NV12, MFVideoInterlace_Progressive,
    MFVideoPrimaries_BT709, MFVideoTransFunc_709, MFVideoTransferMatrix_BT709,
    eAVEncCommonRateControlMode_CBR, eAVEncCommonRateControlMode_PeakConstrainedVBR,
    eAVEncH264VProfile_Main,
};
use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
use windows::Win32::System::Variant::{VARIANT, VT_UI4};
use windows::core::{GUID, Interface};

use crate::d3d::{Gpu, win};

/// Two 32-bit values packed into one attribute, as `MF_MT_FRAME_SIZE` and the like are.
fn pack(high: u32, low: u32) -> u64 {
    (u64::from(high) << 32) | u64::from(low)
}

fn unpack(value: u64) -> (u32, u32) {
    ((value >> 32) as u32, value as u32)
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

/// Threads for a software codec: a quarter of the PC's, at least two, so a proxy made while
/// someone's playing leaves them the rest.
fn worker_threads() -> u32 {
    let cores = std::thread::available_parallelism().map_or(4, |n| n.get() as u32);
    (cores / 4).max(2)
}

/// Takes every output an MFT has ready, through `take`. `Ok(false)` once it needs more input.
/// A format change is handled by `changed` and asked again.
fn pull(
    transform: &IMFTransform,
    provides_samples: bool,
    buffer_size: &mut u32,
    mut changed: impl FnMut() -> Result<(), String>,
    mut take: impl FnMut(IMFSample) -> Result<(), String>,
) -> Result<(), String> {
    loop {
        let sample = if provides_samples {
            None
        } else {
            let sample = unsafe { MFCreateSample() }.map_err(win("MFCreateSample"))?;
            let buffer = unsafe { MFCreateMemoryBuffer(*buffer_size) }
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
        let result = unsafe { transform.ProcessOutput(0, &mut buffers, &mut status) };
        let [buffer] = buffers;
        let sample = ManuallyDrop::into_inner(buffer.pSample);
        drop(ManuallyDrop::into_inner(buffer.pEvents));
        match result {
            Err(e) if e.code() == MF_E_TRANSFORM_NEED_MORE_INPUT => return Ok(()),
            Err(e) if e.code() == MF_E_TRANSFORM_STREAM_CHANGE => {
                changed()?;
                let info = unsafe { transform.GetOutputStreamInfo(0) }
                    .map_err(win("output stream info"))?;
                *buffer_size = info.cbSize.max(*buffer_size);
                continue;
            }
            Err(e) => return Err(format!("{e}")),
            Ok(()) => {}
        }
        if let Some(sample) = sample {
            take(sample)?;
        }
    }
}

/// Hands `sample` to an MFT, taking its output first whenever it won't take more.
fn push(
    transform: &IMFTransform,
    sample: &IMFSample,
    mut drain: impl FnMut() -> Result<(), String>,
) -> Result<(), String> {
    loop {
        match unsafe { transform.ProcessInput(0, sample, 0) } {
            Err(e) if e.code() == MF_E_NOTACCEPTING => drain()?,
            Err(e) => return Err(format!("{e}")),
            Ok(()) => return drain(),
        }
    }
}

/// A decoded frame: the decoder's sample (a GPU texture, or memory when it decodes in software)
/// and when it's shown, in decoder ticks.
pub struct Frame {
    pub sample: IMFSample,
    pub time: i64,
    layout: Layout,
}

/// How the decoder's frames are laid out.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Layout {
    /// The buffers' size, which can be larger than the picture (1080 is coded as 1088).
    size: (u32, u32),
    /// The picture in it.
    visible: (u32, u32),
    /// Bytes from one row to the next, in memory.
    stride: u32,
}

/// Windows' H.264 decoder, on the GPU (DXVA) where it can be.
pub struct Decoder {
    transform: IMFTransform,
    _manager: Option<IMFDXGIDeviceManager>,
    provides_samples: bool,
    buffer_size: u32,
    layout: Layout,
}

impl Decoder {
    /// A decoder for `size` pictures, on `gpu` if `on_gpu` and it can.
    pub fn new(gpu: &Gpu, size: (u32, u32), on_gpu: bool) -> Result<Self, String> {
        let transform: IMFTransform =
            unsafe { CoCreateInstance(&CLSID_MSH264DecoderMFT, None, CLSCTX_INPROC_SERVER) }
                .map_err(win("Windows' H.264 decoder isn't available"))?;
        if let Ok(codec) = transform.cast::<ICodecAPI>() {
            // Only matters when it decodes in software.
            let _ = unsafe {
                codec.SetValue(
                    &CODECAPI_AVDecNumWorkerThreads,
                    &variant_u32(worker_threads()),
                )
            };
        }
        let manager = on_gpu.then(|| hardware(&transform, gpu)).flatten();
        if manager.is_none() {
            tracing::info!("decoding the recording in software");
        }
        let input = unsafe { MFCreateMediaType() }.map_err(win("MFCreateMediaType"))?;
        unsafe {
            input
                .SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)
                .and_then(|()| input.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264))
                .and_then(|()| input.SetUINT64(&MF_MT_FRAME_SIZE, pack(size.0, size.1)))
                .and_then(|()| {
                    input.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)
                })
                .map_err(win("couldn't describe the recording's video"))?;
            transform
                .SetInputType(0, &input, 0)
                .map_err(win("the H.264 decoder won't take the recording's video"))?;
        }
        let mut decoder = Self {
            transform,
            _manager: manager,
            provides_samples: false,
            buffer_size: 0,
            layout: Layout {
                size,
                visible: size,
                stride: size.0,
            },
        };
        decoder.set_output_type(size)?;
        unsafe {
            decoder
                .transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)
                .and_then(|()| {
                    decoder
                        .transform
                        .ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)
                })
                .map_err(win("couldn't start decoding"))?;
        }
        Ok(decoder)
    }

    /// NV12 out, and the layout that comes with it.
    fn set_output_type(&mut self, fallback: (u32, u32)) -> Result<(), String> {
        self.layout = nv12_output(&self.transform, fallback)?;
        let info =
            unsafe { self.transform.GetOutputStreamInfo(0) }.map_err(win("output stream info"))?;
        self.provides_samples = info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES.0 as u32 != 0;
        self.buffer_size = info.cbSize.max(1);
        Ok(())
    }

    /// Decodes one access unit (Annex B), shown at `time` (ticks) for `duration`, and hands the
    /// frames that are done to `out` as they come: on the GPU, the decoder has only so many
    /// frames, and waits for one to be let go before it decodes another.
    pub fn decode(
        &mut self,
        data: &[u8],
        time: i64,
        duration: i64,
        keyframe: bool,
        out: &mut dyn FnMut(Frame) -> Result<(), String>,
    ) -> Result<(), String> {
        let sample = memory_sample(data)?;
        unsafe {
            sample
                .SetSampleTime(time)
                .and_then(|()| sample.SetSampleDuration(duration))
                .and_then(|()| sample.SetUINT32(&MFSampleExtension_CleanPoint, u32::from(keyframe)))
                .map_err(win("couldn't time a frame"))?;
        }
        let transform = self.transform.clone();
        push(&transform, &sample, || self.drain(out))
            .map_err(|e| format!("couldn't decode the recording: {e}"))
    }

    /// Decodes what's left.
    pub fn finish(
        &mut self,
        out: &mut dyn FnMut(Frame) -> Result<(), String>,
    ) -> Result<(), String> {
        unsafe {
            self.transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0)
                .and_then(|()| self.transform.ProcessMessage(MFT_MESSAGE_COMMAND_DRAIN, 0))
                .map_err(win("couldn't finish decoding"))?;
        }
        self.drain(out)
            .map_err(|e| format!("couldn't decode the recording: {e}"))
    }

    fn drain(&mut self, out: &mut dyn FnMut(Frame) -> Result<(), String>) -> Result<(), String> {
        let transform = self.transform.clone();
        let fallback = self.layout.visible;
        let current = std::cell::Cell::new(self.layout);
        let mut buffer_size = self.buffer_size;
        pull(
            &transform,
            self.provides_samples,
            &mut buffer_size,
            || {
                current.set(nv12_output(&transform, fallback)?);
                Ok(())
            },
            |sample| {
                let time = unsafe { sample.GetSampleTime() }.map_err(win("frame time"))?;
                out(Frame {
                    sample,
                    time,
                    layout: current.get(),
                })
            },
        )?;
        self.layout = current.get();
        self.buffer_size = buffer_size;
        if let Ok(info) = unsafe { transform.GetOutputStreamInfo(0) } {
            self.provides_samples = info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES.0 as u32 != 0;
        }
        Ok(())
    }
}

/// Sets NV12 as the decoder's output type, and returns the layout that comes with it.
fn nv12_output(transform: &IMFTransform, fallback: (u32, u32)) -> Result<Layout, String> {
    for i in 0.. {
        let Ok(offered) = (unsafe { transform.GetOutputAvailableType(0, i) }) else {
            break;
        };
        if unsafe { offered.GetGUID(&MF_MT_SUBTYPE) }.ok() == Some(MFVideoFormat_NV12) {
            unsafe { transform.SetOutputType(0, &offered, 0) }
                .map_err(win("the H.264 decoder won't decode to NV12"))?;
            let current = unsafe { transform.GetOutputCurrentType(0) }.unwrap_or(offered);
            return Ok(layout(&current, fallback));
        }
    }
    Err("the H.264 decoder won't decode to NV12".into())
}

/// Gives the decoder the GPU, if it'll take it.
fn hardware(transform: &IMFTransform, gpu: &Gpu) -> Option<IMFDXGIDeviceManager> {
    let (mut token, mut manager) = (0u32, None);
    unsafe { MFCreateDXGIDeviceManager(&mut token, &mut manager) }.ok()?;
    let manager = manager?;
    unsafe { manager.ResetDevice(&gpu.device, token) }.ok()?;
    match unsafe {
        transform.ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, manager.as_raw() as usize)
    } {
        Ok(()) => Some(manager),
        Err(error) => {
            tracing::info!(%error, "the H.264 decoder can't use the GPU");
            None
        }
    }
}

/// The buffers' size and the picture in them, from the decoder's output type.
fn layout(output: &IMFMediaType, fallback: (u32, u32)) -> Layout {
    let size = unsafe { output.GetUINT64(&MF_MT_FRAME_SIZE) }
        .map(unpack)
        .unwrap_or(fallback);
    let mut area = MFVideoArea::default();
    let visible = unsafe {
        output.GetBlob(
            &MF_MT_MINIMUM_DISPLAY_APERTURE,
            std::slice::from_raw_parts_mut(
                (&mut area as *mut MFVideoArea).cast::<u8>(),
                size_of::<MFVideoArea>(),
            ),
            None,
        )
    }
    .ok()
    .map(|()| (area.Area.cx as u32, area.Area.cy as u32))
    .filter(|&(w, h)| w > 0 && h > 0 && w <= size.0 && h <= size.1)
    .unwrap_or((fallback.0.min(size.0), fallback.1.min(size.1)));
    let stride = unsafe { output.GetUINT32(&MF_MT_DEFAULT_STRIDE) }
        .map(|s| (s as i32).unsigned_abs())
        .unwrap_or(size.0)
        .max(size.0);
    Layout {
        size,
        visible,
        stride,
    }
}

/// A sample holding a copy of `data`.
fn memory_sample(data: &[u8]) -> Result<IMFSample, String> {
    let sample = unsafe { MFCreateSample() }.map_err(win("MFCreateSample"))?;
    let buffer =
        unsafe { MFCreateMemoryBuffer(data.len() as u32) }.map_err(win("MFCreateMemoryBuffer"))?;
    unsafe {
        let mut ptr = std::ptr::null_mut();
        buffer.Lock(&mut ptr, None, None).map_err(win("Lock"))?;
        std::ptr::copy_nonoverlapping(data.as_ptr(), ptr, data.len());
        buffer.Unlock().map_err(win("Unlock"))?;
        buffer
            .SetCurrentLength(data.len() as u32)
            .map_err(win("SetCurrentLength"))?;
        sample.AddBuffer(&buffer).map_err(win("AddBuffer"))?;
    }
    Ok(sample)
}

/// One video processor, for one input size and one output.
struct Processor {
    enumerator: ID3D11VideoProcessorEnumerator,
    processor: ID3D11VideoProcessor,
    input: (u32, u32),
    size: (u32, u32),
    output: ID3D11Texture2D,
    view: ID3D11VideoProcessorOutputView,
    staging: ID3D11Texture2D,
}

/// Draws decoded frames scaled into textures of its own and reads them back: NV12 at the
/// proxy's size for the encoder, and BGRA at the picture's own size for the thumbnail.
pub struct Scaler {
    gpu: Gpu,
    video_device: ID3D11VideoDevice,
    video_context: ID3D11VideoContext1,
    proxy: Option<Processor>,
    thumbnail: Option<Processor>,
    /// Where frames decoded in software are put to draw them.
    upload: Option<((u32, u32), ID3D11Texture2D)>,
    size: (u32, u32),
}

impl Scaler {
    pub fn new(gpu: &Gpu, size: (u32, u32)) -> Result<Self, String> {
        Ok(Self {
            gpu: gpu.clone(),
            video_device: gpu
                .device
                .cast()
                .map_err(win("the GPU has no video processor"))?,
            video_context: gpu
                .context
                .cast()
                .map_err(win("the GPU has no video processor"))?,
            proxy: None,
            thumbnail: None,
            upload: None,
            size,
        })
    }

    /// The frame at the proxy's size, as NV12 (`width` bytes a row, the chroma rows after the
    /// luma's).
    pub fn proxy_frame(&mut self, frame: &Frame) -> Result<Vec<u8>, String> {
        let (w, h) = self.size;
        self.draw(frame, false)?;
        let processor = self.proxy.as_ref().unwrap();
        self.read(processor, w as usize, (h + h / 2) as usize)
    }

    /// The frame at its own size, as B, G, R, unused bytes, and its size.
    pub fn full_frame(&mut self, frame: &Frame) -> Result<(Vec<u8>, u32, u32), String> {
        let (w, h) = frame.layout.visible;
        self.draw(frame, true)?;
        let processor = self.thumbnail.as_ref().unwrap();
        let pixels = self.read(processor, w as usize * 4, h as usize)?;
        Ok((pixels, w, h))
    }

    fn draw(&mut self, frame: &Frame, full: bool) -> Result<(), String> {
        let Layout {
            size: (bw, bh),
            visible: (vw, vh),
            ..
        } = frame.layout;
        let (out_size, format, color) = if full {
            (
                (vw, vh),
                DXGI_FORMAT_B8G8R8A8_UNORM,
                DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709,
            )
        } else {
            (
                self.size,
                DXGI_FORMAT_NV12,
                DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709,
            )
        };
        let slot = if full {
            &mut self.thumbnail
        } else {
            &mut self.proxy
        };
        let stale = slot
            .as_ref()
            .is_none_or(|p| p.input != (bw, bh) || (full && p.size != out_size));
        if stale {
            *slot = Some(processor(
                &self.gpu,
                &self.video_device,
                &self.video_context,
                (bw, bh),
                out_size,
                format,
                color,
            )?);
        }
        let (texture, slice) = self.texture(frame)?;
        let processor = if full {
            self.thumbnail.as_ref()
        } else {
            self.proxy.as_ref()
        }
        .unwrap();
        let view_desc = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
            FourCC: 0,
            ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
            Anonymous: D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0 {
                Texture2D: D3D11_TEX2D_VPIV {
                    MipSlice: 0,
                    ArraySlice: slice,
                },
            },
        };
        let mut input = None;
        unsafe {
            self.video_device.CreateVideoProcessorInputView(
                &texture,
                &processor.enumerator,
                &view_desc,
                Some(&mut input),
            )
        }
        .map_err(win("couldn't read a decoded frame on the GPU"))?;
        let source = RECT {
            left: 0,
            top: 0,
            right: vw as i32,
            bottom: vh as i32,
        };
        let dest = RECT {
            left: 0,
            top: 0,
            right: out_size.0 as i32,
            bottom: out_size.1 as i32,
        };
        unsafe {
            self.video_context.VideoProcessorSetStreamSourceRect(
                &processor.processor,
                0,
                true,
                Some(&source),
            );
            self.video_context.VideoProcessorSetStreamDestRect(
                &processor.processor,
                0,
                true,
                Some(&dest),
            );
        }
        let streams = [D3D11_VIDEO_PROCESSOR_STREAM {
            Enable: true.into(),
            pInputSurface: ManuallyDrop::new(input),
            ..Default::default()
        }];
        let result = unsafe {
            self.video_context
                .VideoProcessorBlt(&processor.processor, &processor.view, 0, &streams)
        };
        let [stream] = streams;
        drop(ManuallyDrop::into_inner(stream.pInputSurface));
        result.map_err(win("couldn't scale a frame"))?;
        unsafe {
            self.gpu
                .context
                .CopyResource(&processor.staging, &processor.output);
        }
        Ok(())
    }

    /// The frame's texture and which of its array's slices it's in: the decoder's own, or, for
    /// a frame decoded in software, a copy in a texture of this scaler's.
    fn texture(&mut self, frame: &Frame) -> Result<(ID3D11Texture2D, u32), String> {
        let size = frame.layout.size;
        let buffer = unsafe { frame.sample.GetBufferByIndex(0) }.map_err(win("frame buffer"))?;
        if let Ok(dxgi) = buffer.cast::<IMFDXGIBuffer>() {
            let mut texture: *mut std::ffi::c_void = std::ptr::null_mut();
            unsafe { dxgi.GetResource(&ID3D11Texture2D::IID, &mut texture) }
                .map_err(win("the decoded frame's texture"))?;
            let texture = unsafe { ID3D11Texture2D::from_raw(texture) };
            let slice = unsafe { dxgi.GetSubresourceIndex() }.map_err(win("subresource"))?;
            return Ok((texture, slice));
        }
        if self.upload.as_ref().is_none_or(|(s, _)| *s != size) {
            let desc = D3D11_TEXTURE2D_DESC {
                Width: size.0,
                Height: size.1,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_NV12,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_DEFAULT,
                BindFlags: D3D11_BIND_RENDER_TARGET.0 as u32,
                ..Default::default()
            };
            let mut texture = None;
            unsafe {
                self.gpu
                    .device
                    .CreateTexture2D(&desc, None, Some(&mut texture))
            }
            .map_err(win("couldn't create a frame texture"))?;
            self.upload = Some((size, texture.ok_or("Direct3D returned no texture")?));
        }
        let texture = self.upload.as_ref().unwrap().1.clone();
        // NV12 in memory is the luma rows then the chroma rows, `pitch` apart, as Direct3D
        // takes it.
        let upload = |data: *const u8, pitch: u32, length: usize| {
            if length < pitch as usize * (size.1 as usize * 3 / 2) {
                return Err("the decoded frame is smaller than its size says".to_string());
            }
            unsafe {
                self.gpu
                    .context
                    .UpdateSubresource(&texture, 0, None, data.cast(), pitch, 0);
            }
            Ok(())
        };
        if let Ok(buffer_2d) = buffer.cast::<IMF2DBuffer>() {
            let (mut scanline0, mut pitch) = (std::ptr::null_mut(), 0i32);
            unsafe { buffer_2d.Lock2D(&mut scanline0, &mut pitch) }
                .map_err(win("couldn't read a decoded frame"))?;
            let length = pitch.unsigned_abs() as usize * (size.1 as usize * 3 / 2);
            let uploaded = upload(scanline0, pitch.unsigned_abs(), length);
            let _ = unsafe { buffer_2d.Unlock2D() };
            uploaded?;
        } else {
            let (mut data, mut length) = (std::ptr::null_mut(), 0u32);
            unsafe { buffer.Lock(&mut data, None, Some(&mut length)) }
                .map_err(win("couldn't read a decoded frame"))?;
            let uploaded = upload(data, frame.layout.stride, length as usize);
            let _ = unsafe { buffer.Unlock() };
            uploaded?;
        }
        Ok((texture, 0))
    }

    /// `rows` rows of `row` bytes from the processor's staging texture. NV12's chroma plane
    /// follows its luma plane's rows, `RowPitch` apart like them.
    fn read(&self, processor: &Processor, row: usize, rows: usize) -> Result<Vec<u8>, String> {
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        unsafe {
            self.gpu
                .context
                .Map(&processor.staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
        }
        .map_err(win("couldn't read a scaled frame"))?;
        let pitch = mapped.RowPitch as usize;
        let mut out = vec![0u8; row * rows];
        for y in 0..rows {
            let source = unsafe {
                std::slice::from_raw_parts(mapped.pData.cast::<u8>().add(pitch * y), row)
            };
            out[y * row..(y + 1) * row].copy_from_slice(source);
        }
        unsafe { self.gpu.context.Unmap(&processor.staging, 0) };
        Ok(out)
    }
}

fn processor(
    gpu: &Gpu,
    device: &ID3D11VideoDevice,
    context: &ID3D11VideoContext1,
    input: (u32, u32),
    output: (u32, u32),
    format: DXGI_FORMAT,
    color: DXGI_COLOR_SPACE_TYPE,
) -> Result<Processor, String> {
    let rate = DXGI_RATIONAL {
        Numerator: 60,
        Denominator: 1,
    };
    let desc = D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
        InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
        InputFrameRate: rate,
        InputWidth: input.0.max(1),
        InputHeight: input.1.max(1),
        OutputFrameRate: rate,
        OutputWidth: output.0,
        OutputHeight: output.1,
        Usage: D3D11_VIDEO_USAGE_PLAYBACK_NORMAL,
    };
    let enumerator = unsafe { device.CreateVideoProcessorEnumerator(&desc) }
        .map_err(win("couldn't create a video processor"))?;
    let processor = unsafe { device.CreateVideoProcessor(&enumerator, 0) }
        .map_err(win("couldn't create a video processor"))?;
    unsafe {
        context.VideoProcessorSetStreamFrameFormat(
            &processor,
            0,
            D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
        );
        context.VideoProcessorSetStreamAutoProcessingMode(&processor, 0, false);
        // Recordings are BT.709, studio range (see crate::video::convert).
        context.VideoProcessorSetStreamColorSpace1(
            &processor,
            0,
            DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709,
        );
        context.VideoProcessorSetOutputColorSpace1(&processor, color);
    }
    let texture_desc = D3D11_TEXTURE2D_DESC {
        Width: output.0,
        Height: output.1,
        MipLevels: 1,
        ArraySize: 1,
        Format: format,
        SampleDesc: DXGI_SAMPLE_DESC {
            Count: 1,
            Quality: 0,
        },
        Usage: D3D11_USAGE_DEFAULT,
        BindFlags: D3D11_BIND_RENDER_TARGET.0 as u32,
        ..Default::default()
    };
    let mut texture = None;
    unsafe {
        gpu.device
            .CreateTexture2D(&texture_desc, None, Some(&mut texture))
    }
    .map_err(win("couldn't create a frame texture"))?;
    let texture = texture.ok_or("Direct3D returned no texture")?;
    let view_desc = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC {
        ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2D,
        Anonymous: D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0 {
            Texture2D: D3D11_TEX2D_VPOV { MipSlice: 0 },
        },
    };
    let mut view = None;
    unsafe {
        device.CreateVideoProcessorOutputView(&texture, &enumerator, &view_desc, Some(&mut view))
    }
    .map_err(win("couldn't create an output view"))?;
    let staging_desc = D3D11_TEXTURE2D_DESC {
        Usage: D3D11_USAGE_STAGING,
        BindFlags: 0,
        CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
        ..texture_desc
    };
    let mut staging = None;
    unsafe {
        gpu.device
            .CreateTexture2D(&staging_desc, None, Some(&mut staging))
    }
    .map_err(win("couldn't create a frame texture"))?;
    Ok(Processor {
        enumerator,
        processor,
        input,
        size: output,
        output: texture,
        view: view.ok_or("Direct3D returned no output view")?,
        staging: staging.ok_or("Direct3D returned no texture")?,
    })
}

/// One encoded frame, Annex B.
pub struct Encoded {
    pub data: Vec<u8>,
    pub keyframe: bool,
}

/// What the encoder is asked for.
pub struct EncodeSettings {
    pub size: (u32, u32),
    pub fps: u32,
    pub gop: u32,
    /// Bits a second, on average.
    pub bitrate: u32,
    /// The most bits a second it peaks at.
    pub max_bitrate: u32,
}

/// Windows' software H.264 encoder: Main profile, no B-frames, peak-constrained VBR.
pub struct Encoder {
    transform: IMFTransform,
    provides_samples: bool,
    buffer_size: u32,
    settings: EncodeSettings,
    /// The parameter sets from the output type, for an encoder that doesn't put them in the
    /// stream.
    sequence_header: Vec<u8>,
    frames_in: u64,
}

impl Encoder {
    pub fn new(settings: EncodeSettings) -> Result<Self, String> {
        let transform: IMFTransform =
            unsafe { CoCreateInstance(&CLSID_MSH264EncoderMFT, None, CLSCTX_INPROC_SERVER) }
                .map_err(win("Windows' H.264 encoder isn't available"))?;
        let codec: ICodecAPI = transform
            .cast()
            .map_err(win("the H.264 encoder takes no settings"))?;
        unsafe {
            // Peaks up to the spec's maximum, with a buffer of three seconds' worth: as the
            // FFmpeg proxy's -maxrate and -bufsize.
            let peak = codec
                .SetValue(
                    &CODECAPI_AVEncCommonRateControlMode,
                    &variant_u32(eAVEncCommonRateControlMode_PeakConstrainedVBR.0 as u32),
                )
                .and_then(|()| {
                    codec.SetValue(
                        &CODECAPI_AVEncCommonMaxBitRate,
                        &variant_u32(settings.max_bitrate.max(settings.bitrate)),
                    )
                });
            if peak.is_err() {
                codec
                    .SetValue(
                        &CODECAPI_AVEncCommonRateControlMode,
                        &variant_u32(eAVEncCommonRateControlMode_CBR.0 as u32),
                    )
                    .map_err(win("couldn't set the H.264 encoder's rate control"))?;
            }
            codec
                .SetValue(
                    &CODECAPI_AVEncCommonMeanBitRate,
                    &variant_u32(settings.bitrate),
                )
                .map_err(win("couldn't set the bitrate"))?;
            let _ = codec.SetValue(
                &CODECAPI_AVEncCommonBufferSize,
                &variant_u32(settings.bitrate.saturating_mul(3)),
            );
            codec
                .SetValue(&CODECAPI_AVEncMPVGOPSize, &variant_u32(settings.gop))
                .map_err(win("couldn't set the keyframe interval"))?;
            codec
                .SetValue(&CODECAPI_AVEncMPVDefaultBPictureCount, &variant_u32(0))
                .map_err(win("couldn't turn off B-frames"))?;
            let _ = codec.SetValue(
                &CODECAPI_AVEncNumWorkerThreads,
                &variant_u32(worker_threads()),
            );
        }
        let output = video_type(&settings, MFVideoFormat_H264)?;
        unsafe {
            output
                .SetUINT32(&MF_MT_AVG_BITRATE, settings.bitrate)
                .and_then(|()| {
                    output.SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_Main.0 as u32)
                })
                .map_err(win("couldn't describe the proxy's video"))?;
            transform
                .SetOutputType(0, &output, 0)
                .map_err(win("the H.264 encoder won't encode the proxy's size"))?;
        }
        let input = video_type(&settings, MFVideoFormat_NV12)?;
        unsafe {
            input
                .SetUINT32(&MF_MT_DEFAULT_STRIDE, settings.size.0)
                .map_err(win("stride"))?;
            transform
                .SetInputType(0, &input, 0)
                .map_err(win("the H.264 encoder won't take NV12"))?;
        }
        let sequence_header = unsafe { transform.GetOutputCurrentType(0) }
            .ok()
            .and_then(|t| {
                let size = unsafe { t.GetBlobSize(&MF_MT_MPEG_SEQUENCE_HEADER) }.ok()?;
                let mut blob = vec![0u8; size as usize];
                unsafe { t.GetBlob(&MF_MT_MPEG_SEQUENCE_HEADER, &mut blob, None) }.ok()?;
                Some(blob)
            })
            .unwrap_or_default();
        let info =
            unsafe { transform.GetOutputStreamInfo(0) }.map_err(win("output stream info"))?;
        unsafe {
            transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)
                .and_then(|()| transform.ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0))
                .map_err(win("couldn't start encoding"))?;
        }
        Ok(Self {
            transform,
            provides_samples: info.dwFlags & MFT_OUTPUT_STREAM_PROVIDES_SAMPLES.0 as u32 != 0,
            buffer_size: info.cbSize.max(1 << 20),
            settings,
            sequence_header,
            frames_in: 0,
        })
    }

    /// Encodes the next frame (NV12, `width` bytes a row) and adds what's done to `out`.
    pub fn encode(&mut self, nv12: &[u8], out: &mut Vec<Encoded>) -> Result<(), String> {
        let sample = memory_sample(nv12)?;
        let interval = 10_000_000 / i64::from(self.settings.fps);
        unsafe {
            sample
                .SetSampleTime(self.frames_in as i64 * interval)
                .and_then(|()| sample.SetSampleDuration(interval))
                .map_err(win("couldn't time a frame"))?;
        }
        self.frames_in += 1;
        let transform = self.transform.clone();
        push(&transform, &sample, || self.drain(out))
            .map_err(|e| format!("couldn't encode the proxy: {e}"))
    }

    /// Encodes what's left.
    pub fn finish(&mut self, out: &mut Vec<Encoded>) -> Result<(), String> {
        unsafe {
            self.transform
                .ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0)
                .and_then(|()| self.transform.ProcessMessage(MFT_MESSAGE_COMMAND_DRAIN, 0))
                .map_err(win("couldn't finish encoding"))?;
        }
        self.drain(out)
            .map_err(|e| format!("couldn't encode the proxy: {e}"))
    }

    fn drain(&mut self, out: &mut Vec<Encoded>) -> Result<(), String> {
        let transform = self.transform.clone();
        let header = &self.sequence_header;
        pull(
            &transform,
            self.provides_samples,
            &mut self.buffer_size,
            || Err("the H.264 encoder changed its format".into()),
            |sample| {
                let mut data = read_bytes(&sample)?;
                let keyframe = crate::video::h264::has_idr(&data);
                // The MP4's header needs the parameter sets from the first keyframe.
                if keyframe && out.is_empty() && crate::video::h264::parameter_sets(&data).is_none()
                {
                    data = [header.as_slice(), &data].concat();
                }
                out.push(Encoded { data, keyframe });
                Ok(())
            },
        )
    }
}

fn read_bytes(sample: &IMFSample) -> Result<Vec<u8>, String> {
    let buffer = unsafe { sample.ConvertToContiguousBuffer() }
        .map_err(win("couldn't read an encoded frame"))?;
    let (mut data, mut len) = (std::ptr::null_mut(), 0u32);
    unsafe { buffer.Lock(&mut data, None, Some(&mut len)) }
        .map_err(win("couldn't read an encoded frame"))?;
    let bytes = unsafe { std::slice::from_raw_parts(data, len as usize) }.to_vec();
    let _ = unsafe { buffer.Unlock() };
    Ok(bytes)
}

fn video_type(settings: &EncodeSettings, subtype: GUID) -> Result<IMFMediaType, String> {
    let t = unsafe { MFCreateMediaType() }.map_err(win("MFCreateMediaType"))?;
    let (w, h) = settings.size;
    unsafe {
        t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)
            .and_then(|()| t.SetGUID(&MF_MT_SUBTYPE, &subtype))
            .and_then(|()| t.SetUINT64(&MF_MT_FRAME_SIZE, pack(w, h)))
            .and_then(|()| t.SetUINT64(&MF_MT_FRAME_RATE, pack(settings.fps, 1)))
            .and_then(|()| t.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pack(1, 1)))
            .and_then(|()| {
                t.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)
            })
            .and_then(|()| t.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32))
            .and_then(|()| t.SetUINT32(&MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709.0 as u32))
            .and_then(|()| t.SetUINT32(&MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709.0 as u32))
            .and_then(|()| t.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32))
    }
    .map_err(win("couldn't describe the proxy's video"))?;
    Ok(t)
}
