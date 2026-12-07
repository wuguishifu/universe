//! Turns captured frames (BGRA, the window's size) into what the encoder takes (NV12, the run's
//! fixed size), on the GPU with its video processor.
//!
//! A window resized while it's recorded is scaled to fit and letterboxed rather than starting
//! over: H.264 needs one size for the whole stream. Colours go from full-range RGB to studio-range
//! BT.709, which is what the encoder tags the stream as.

use std::mem::ManuallyDrop;

use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Direct3D11::{
    D3D11_BIND_RENDER_TARGET, D3D11_TEX2D_VPIV, D3D11_TEX2D_VPOV, D3D11_TEXTURE2D_DESC,
    D3D11_USAGE_DEFAULT, D3D11_VIDEO_COLOR, D3D11_VIDEO_COLOR_0, D3D11_VIDEO_COLOR_RGBA,
    D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE, D3D11_VIDEO_PROCESSOR_CONTENT_DESC,
    D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC, D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0,
    D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC, D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0,
    D3D11_VIDEO_PROCESSOR_STREAM, D3D11_VIDEO_USAGE_PLAYBACK_NORMAL,
    D3D11_VPIV_DIMENSION_TEXTURE2D, D3D11_VPOV_DIMENSION_TEXTURE2D, ID3D11Texture2D,
    ID3D11VideoContext1, ID3D11VideoDevice, ID3D11VideoProcessor, ID3D11VideoProcessorEnumerator,
    ID3D11VideoProcessorInputView, ID3D11VideoProcessorOutputView,
};
use windows::Win32::Graphics::Dxgi::Common::{
    DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709, DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709,
    DXGI_FORMAT_NV12, DXGI_RATIONAL, DXGI_SAMPLE_DESC,
};
use windows::core::Interface;

use crate::d3d::{Gpu, win};
use crate::video::card;

/// Output textures cycled through. The encoder holds on to a few frames while it works on them,
/// so a texture isn't drawn over until several frames later.
const RING: usize = 8;

/// The size to encode a window of `width` x `height` at: scaled down, aspect kept, to no taller
/// than `max_height` if one's given (never up), then rounded down to even, as 4:2:0 H.264 needs,
/// and at least 2x2.
pub fn output_size(width: u32, height: u32, max_height: Option<u32>) -> (u32, u32) {
    let (width, height) = match max_height {
        Some(max) if height > max => {
            let scaled = u64::from(width) * u64::from(max) / u64::from(height);
            (scaled as u32, max)
        }
        _ => (width, height),
    };
    ((width & !1).max(2), (height & !1).max(2))
}

/// The part of a `content` sized frame to encode: the window's client `area` (see
/// [`crate::client_area`]) where it's inside the frame, else the whole frame. A window being
/// resized can briefly have a client area that doesn't match the frame it's in.
pub fn crop(area: Option<RECT>, content: (u32, u32)) -> RECT {
    let whole = RECT {
        left: 0,
        top: 0,
        right: content.0 as i32,
        bottom: content.1 as i32,
    };
    match area {
        Some(a)
            if a.left >= 0
                && a.top >= 0
                && a.right <= whole.right
                && a.bottom <= whole.bottom
                && a.right - a.left >= 2
                && a.bottom - a.top >= 2 =>
        {
            a
        }
        _ => whole,
    }
}

/// Where a `src` sized picture goes in a `dst` sized frame: as large as fits, aspect kept,
/// centred.
pub fn fit(src: (u32, u32), dst: (u32, u32)) -> RECT {
    let (sw, sh) = (u64::from(src.0.max(1)), u64::from(src.1.max(1)));
    let (dw, dh) = (u64::from(dst.0), u64::from(dst.1));
    // Width-limited if the source is wider than the destination, else height-limited.
    let (w, h) = if sw * dh >= sh * dw {
        (dw, (sh * dw / sw).min(dh))
    } else {
        ((sw * dh / sh).min(dw), dh)
    };
    let (left, top) = ((dw - w) / 2, (dh - h) / 2);
    RECT {
        left: left as i32,
        top: top as i32,
        right: (left + w) as i32,
        bottom: (top + h) as i32,
    }
}

struct Processor {
    enumerator: ID3D11VideoProcessorEnumerator,
    processor: ID3D11VideoProcessor,
    /// The input size it was made for.
    input: (u32, u32),
}

pub struct Converter {
    video_device: ID3D11VideoDevice,
    video_context: ID3D11VideoContext1,
    processor: Processor,
    size: (u32, u32),
    outputs: Vec<(ID3D11Texture2D, ID3D11VideoProcessorOutputView)>,
    next: usize,
    /// The card shown while the window is minimized (see [`card`]), converted.
    card: ID3D11Texture2D,
}

impl Converter {
    /// Converts to `size` (see [`output_size`]), from frames about `input` large.
    pub fn new(gpu: &Gpu, size: (u32, u32), input: (u32, u32)) -> Result<Self, String> {
        let video_device: ID3D11VideoDevice = gpu
            .device
            .cast()
            .map_err(win("the GPU has no video processor"))?;
        let video_context: ID3D11VideoContext1 = gpu
            .context
            .cast()
            .map_err(win("the GPU has no video processor"))?;
        let processor = processor(&video_device, &video_context, input, size)?;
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
        let mut outputs = Vec::with_capacity(RING);
        for _ in 0..RING {
            outputs.push(output(gpu, &video_device, &processor.enumerator, &desc)?);
        }
        // The card goes in a texture of its own, converted once: it's never drawn over.
        let (card, card_view) = output(gpu, &video_device, &processor.enumerator, &desc)?;
        let mut converter = Self {
            video_device,
            video_context,
            processor,
            size,
            outputs,
            next: 0,
            card,
        };
        let drawn = card::draw(gpu, size)?;
        let whole = RECT {
            left: 0,
            top: 0,
            right: size.0 as i32,
            bottom: size.1 as i32,
        };
        converter.draw(&drawn, whole, &card_view)?;
        Ok(converter)
    }

    pub fn size(&self) -> (u32, u32) {
        self.size
    }

    /// Draws the `source` part of `texture` (a captured frame: see [`crop`]) into the next
    /// output texture, letterboxed, and returns that texture.
    pub fn convert(
        &mut self,
        texture: &ID3D11Texture2D,
        source: RECT,
    ) -> Result<ID3D11Texture2D, String> {
        let (output, view) = self.next_output();
        self.draw(texture, source, &view)?;
        Ok(output)
    }

    /// The card, converted.
    pub fn card(&self) -> ID3D11Texture2D {
        self.card.clone()
    }

    /// Draws the `source` part of `texture` into `output`, letterboxed.
    fn draw(
        &mut self,
        texture: &ID3D11Texture2D,
        source: RECT,
        output: &ID3D11VideoProcessorOutputView,
    ) -> Result<(), String> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { texture.GetDesc(&mut desc) };
        // The frame pool follows the window's size; so does the processor.
        if (desc.Width, desc.Height) != self.processor.input {
            self.processor = processor(
                &self.video_device,
                &self.video_context,
                (desc.Width, desc.Height),
                self.size,
            )?;
        }
        let source = crop(Some(source), (desc.Width, desc.Height));
        let view_desc = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
            FourCC: 0,
            ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
            Anonymous: D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0 {
                Texture2D: D3D11_TEX2D_VPIV {
                    MipSlice: 0,
                    ArraySlice: 0,
                },
            },
        };
        let mut input = None;
        unsafe {
            self.video_device.CreateVideoProcessorInputView(
                texture,
                &self.processor.enumerator,
                &view_desc,
                Some(&mut input),
            )
        }
        .map_err(win("couldn't create an input view"))?;
        let input = input.ok_or("Direct3D returned no input view")?;
        let size = (
            (source.right - source.left) as u32,
            (source.bottom - source.top) as u32,
        );
        let dest = fit(size, self.size);
        let processor = &self.processor.processor;
        unsafe {
            self.video_context
                .VideoProcessorSetStreamSourceRect(processor, 0, true, Some(&source));
            self.video_context
                .VideoProcessorSetStreamDestRect(processor, 0, true, Some(&dest));
        }
        self.blt(input, output)
    }

    fn next_output(&mut self) -> (ID3D11Texture2D, ID3D11VideoProcessorOutputView) {
        let output = self.outputs[self.next].clone();
        self.next = (self.next + 1) % self.outputs.len();
        output
    }

    fn blt(
        &self,
        input: ID3D11VideoProcessorInputView,
        output: &ID3D11VideoProcessorOutputView,
    ) -> Result<(), String> {
        let streams = [D3D11_VIDEO_PROCESSOR_STREAM {
            Enable: true.into(),
            pInputSurface: ManuallyDrop::new(Some(input)),
            ..Default::default()
        }];
        let result = unsafe {
            self.video_context
                .VideoProcessorBlt(&self.processor.processor, output, 0, &streams)
        };
        // The stream's input view isn't dropped by the struct.
        let [stream] = streams;
        drop(ManuallyDrop::into_inner(stream.pInputSurface));
        result.map_err(win("couldn't convert a frame"))
    }
}

/// An NV12 texture the converter can draw into, and its view.
fn output(
    gpu: &Gpu,
    device: &ID3D11VideoDevice,
    enumerator: &ID3D11VideoProcessorEnumerator,
    desc: &D3D11_TEXTURE2D_DESC,
) -> Result<(ID3D11Texture2D, ID3D11VideoProcessorOutputView), String> {
    let mut texture = None;
    unsafe { gpu.device.CreateTexture2D(desc, None, Some(&mut texture)) }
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
        device.CreateVideoProcessorOutputView(&texture, enumerator, &view_desc, Some(&mut view))
    }
    .map_err(win("couldn't create an output view"))?;
    Ok((texture, view.ok_or("Direct3D returned no output view")?))
}

fn processor(
    device: &ID3D11VideoDevice,
    context: &ID3D11VideoContext1,
    input: (u32, u32),
    output: (u32, u32),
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
    let black = D3D11_VIDEO_COLOR {
        Anonymous: D3D11_VIDEO_COLOR_0 {
            RGBA: D3D11_VIDEO_COLOR_RGBA {
                R: 0.0,
                G: 0.0,
                B: 0.0,
                A: 1.0,
            },
        },
    };
    unsafe {
        context.VideoProcessorSetStreamFrameFormat(
            &processor,
            0,
            D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
        );
        // No denoising, sharpening or the like: frames as the game drew them.
        context.VideoProcessorSetStreamAutoProcessingMode(&processor, 0, false);
        context.VideoProcessorSetStreamColorSpace1(
            &processor,
            0,
            DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709,
        );
        context.VideoProcessorSetOutputColorSpace1(
            &processor,
            DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709,
        );
        context.VideoProcessorSetOutputBackgroundColor(&processor, false, &black);
    }
    Ok(Processor {
        enumerator,
        processor,
        input,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(r: RECT) -> (i32, i32, i32, i32) {
        (r.left, r.top, r.right, r.bottom)
    }

    #[test]
    fn encodes_at_an_even_size() {
        assert_eq!(output_size(1921, 1081, None), (1920, 1080));
        assert_eq!(output_size(1284, 767, None), (1284, 766));
        assert_eq!(output_size(0, 1, None), (2, 2));
    }

    #[test]
    fn scales_down_to_the_highest_resolution_asked_for() {
        // 4K to 1080p and 720p.
        assert_eq!(output_size(3840, 2160, Some(1080)), (1920, 1080));
        assert_eq!(output_size(3840, 2160, Some(720)), (1280, 720));
        // Ultrawide keeps its shape.
        assert_eq!(output_size(3440, 1440, Some(1080)), (2580, 1080));
        // An odd width after scaling is still rounded down to even.
        assert_eq!(output_size(2561, 1440, Some(720)), (1280, 720));
        // Already small enough: left as it is, never scaled up.
        assert_eq!(output_size(1280, 720, Some(1080)), (1280, 720));
        assert_eq!(output_size(1920, 1080, Some(1080)), (1920, 1080));
    }

    #[test]
    fn crops_to_the_client_area_when_its_in_the_frame() {
        let area = |left, top, right, bottom| RECT {
            left,
            top,
            right,
            bottom,
        };
        // A window with a title bar: its client area, below it.
        assert_eq!(
            rect(crop(Some(area(0, 31, 1280, 751)), (1280, 751))),
            (0, 31, 1280, 751)
        );
        // Borderless (a game, full screen): the whole frame.
        assert_eq!(
            rect(crop(Some(area(0, 0, 1920, 1080)), (1920, 1080))),
            (0, 0, 1920, 1080)
        );
        // Mid-resize, the client area is already larger than the frame: the whole frame.
        assert_eq!(
            rect(crop(Some(area(0, 31, 1600, 931)), (1280, 751))),
            (0, 0, 1280, 751)
        );
        // Unknown (the window just closed): the whole frame.
        assert_eq!(rect(crop(None, (1280, 751))), (0, 0, 1280, 751));
    }

    #[test]
    fn letterboxes_a_resized_window() {
        // The same size: fills the frame.
        assert_eq!(rect(fit((1920, 1080), (1920, 1080))), (0, 0, 1920, 1080));
        // Twice as large, same shape: scaled down to fill.
        assert_eq!(rect(fit((3840, 2160), (1920, 1080))), (0, 0, 1920, 1080));
        // Narrower: bars at the sides.
        assert_eq!(rect(fit((1080, 1080), (1920, 1080))), (420, 0, 1500, 1080));
        // Wider: bars above and below.
        assert_eq!(rect(fit((1920, 540), (1920, 1080))), (0, 270, 1920, 810));
        // A window minimized to nothing doesn't divide by zero.
        assert_eq!(rect(fit((0, 0), (1920, 1080))), (420, 0, 1500, 1080));
    }
}
