//! The card a clip shows while the window is minimized: "Window not in focus", drawn once per run
//! with Direct2D onto a texture the size of the video.

use windows::Win32::Graphics::Direct2D::Common::{
    D2D_RECT_F, D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_COLOR_F, D2D1_PIXEL_FORMAT,
};
use windows::Win32::Graphics::Direct2D::{
    D2D1_DRAW_TEXT_OPTIONS_NONE, D2D1_FACTORY_TYPE_SINGLE_THREADED, D2D1_FEATURE_LEVEL_DEFAULT,
    D2D1_RENDER_TARGET_PROPERTIES, D2D1_RENDER_TARGET_TYPE_DEFAULT, D2D1_RENDER_TARGET_USAGE_NONE,
    D2D1CreateFactory, ID2D1Factory, ID2D1RenderTarget,
};
use windows::Win32::Graphics::Direct3D11::{
    D3D11_BIND_RENDER_TARGET, D3D11_TEXTURE2D_DESC, D3D11_USAGE_DEFAULT, ID3D11Texture2D,
};
use windows::Win32::Graphics::DirectWrite::{
    DWRITE_FACTORY_TYPE_SHARED, DWRITE_FONT_STRETCH_NORMAL, DWRITE_FONT_STYLE_NORMAL,
    DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_MEASURING_MODE_NATURAL, DWRITE_PARAGRAPH_ALIGNMENT_CENTER,
    DWRITE_TEXT_ALIGNMENT_CENTER, DWriteCreateFactory, IDWriteFactory,
};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::IDXGISurface;
use windows::core::{Interface, w};

use crate::d3d::{Gpu, win};

pub const TITLE: &str = "Window not in focus";

const BACKGROUND: D2D1_COLOR_F = rgb(0x12, 0x12, 0x16);
const TEXT_COLOR: D2D1_COLOR_F = rgb(0xf2, 0xf2, 0xf5);

const fn rgb(r: u8, g: u8, b: u8) -> D2D1_COLOR_F {
    D2D1_COLOR_F {
        r: r as f32 / 255.0,
        g: g as f32 / 255.0,
        b: b as f32 / 255.0,
        a: 1.0,
    }
}

/// The title's font size in a `size` frame: scaled with the frame's height (so a 4K clip and a
/// 720p one look the same), but not wider than it. "Window not in focus" is about 9 times as wide
/// as its font size.
pub fn font_size(size: (u32, u32)) -> f32 {
    (size.1 as f32 * 0.05).min(size.0 as f32 * 0.08).max(1.0)
}

/// The card, `size` large, as a BGRA texture on `gpu`.
pub fn draw(gpu: &Gpu, size: (u32, u32)) -> Result<ID3D11Texture2D, String> {
    let desc = D3D11_TEXTURE2D_DESC {
        Width: size.0,
        Height: size.1,
        MipLevels: 1,
        ArraySize: 1,
        Format: DXGI_FORMAT_B8G8R8A8_UNORM,
        SampleDesc: DXGI_SAMPLE_DESC {
            Count: 1,
            Quality: 0,
        },
        Usage: D3D11_USAGE_DEFAULT,
        BindFlags: D3D11_BIND_RENDER_TARGET.0 as u32,
        ..Default::default()
    };
    let mut texture = None;
    unsafe { gpu.device.CreateTexture2D(&desc, None, Some(&mut texture)) }
        .map_err(win("couldn't create the card's texture"))?;
    let texture = texture.ok_or("Direct3D returned no texture")?;
    let surface: IDXGISurface = texture.cast().map_err(win("IDXGISurface"))?;

    let factory: ID2D1Factory =
        unsafe { D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None) }
            .map_err(win("couldn't start Direct2D"))?;
    let target: ID2D1RenderTarget = unsafe {
        factory.CreateDxgiSurfaceRenderTarget(
            &surface,
            &D2D1_RENDER_TARGET_PROPERTIES {
                r#type: D2D1_RENDER_TARGET_TYPE_DEFAULT,
                pixelFormat: D2D1_PIXEL_FORMAT {
                    format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
                },
                // 96 DPI: one unit is one pixel.
                dpiX: 96.0,
                dpiY: 96.0,
                usage: D2D1_RENDER_TARGET_USAGE_NONE,
                minLevel: D2D1_FEATURE_LEVEL_DEFAULT,
            },
        )
    }
    .map_err(win("couldn't draw on the card's texture"))?;
    let write: IDWriteFactory = unsafe { DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED) }
        .map_err(win("couldn't start DirectWrite"))?;

    let format = unsafe {
        write.CreateTextFormat(
            w!("Segoe UI"),
            None,
            DWRITE_FONT_WEIGHT_SEMI_BOLD,
            DWRITE_FONT_STYLE_NORMAL,
            DWRITE_FONT_STRETCH_NORMAL,
            font_size(size),
            w!("en-us"),
        )
    }
    .map_err(win("couldn't pick the card's font"))?;
    // Centred in the frame.
    unsafe {
        format
            .SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER)
            .and_then(|()| format.SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER))
    }
    .map_err(win("couldn't lay out the card"))?;
    let brush = unsafe { target.CreateSolidColorBrush(&TEXT_COLOR, None) }
        .map_err(win("couldn't create a brush"))?;
    let text: Vec<u16> = TITLE.encode_utf16().collect();
    unsafe {
        target.BeginDraw();
        target.Clear(Some(&BACKGROUND));
        target.DrawText(
            &text,
            &format,
            &D2D_RECT_F {
                left: 0.0,
                top: 0.0,
                right: size.0 as f32,
                bottom: size.1 as f32,
            },
            &brush,
            D2D1_DRAW_TEXT_OPTIONS_NONE,
            DWRITE_MEASURING_MODE_NATURAL,
        );
    }
    unsafe { target.EndDraw(None, None) }.map_err(win("couldn't draw the card"))?;
    Ok(texture)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scales_the_title_with_the_frame() {
        assert_eq!(font_size((1920, 1080)), 54.0);
        // Twice the size, twice as large.
        assert_eq!(font_size((3840, 2160)), 108.0);
    }

    #[test]
    fn keeps_the_title_inside_a_narrow_frame() {
        // A tall, narrow window: the width limits the font.
        assert_eq!(font_size((400, 1080)), 32.0);
        // Font size times about 9 is the title's width.
        assert!(font_size((400, 1080)) * 9.0 < 400.0);
    }
}
