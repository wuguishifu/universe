//! The Direct3D 11 device capture, conversion and encoding share, so frames stay on one GPU.
//!
//! On a machine with two GPUs (a laptop's integrated one and its discrete one), it's made on the
//! GPU driving the recorded monitor (or the window's): that's where Windows.Graphics.Capture's
//! frames are, so there's no copying every frame from one GPU to the other.

use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Win32::Foundation::{HMODULE, LUID};
use windows::Win32::Graphics::Direct3D::{
    D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_UNKNOWN, D3D_FEATURE_LEVEL_11_0,
    D3D_FEATURE_LEVEL_11_1,
};
use windows::Win32::Graphics::Direct3D11::{
    D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_CREATE_DEVICE_VIDEO_SUPPORT, D3D11_SDK_VERSION,
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Multithread,
};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIAdapter, IDXGIDevice, IDXGIFactory1,
};
use windows::Win32::Graphics::Gdi::{HMONITOR, MONITOR_DEFAULTTONEAREST, MonitorFromWindow};
use windows::Win32::System::WinRT::Direct3D11::CreateDirect3D11DeviceFromDXGIDevice;
use windows::core::Interface;

use crate::window_list::hwnd;

/// Picks the adapter whose name contains this, instead of the monitor's: to compare GPUs.
pub const ADAPTER_ENV: &str = "CLIPPER_ADAPTER";

/// A D3D11 device, as both Win32 (for conversion and encoding) and WinRT (for capture) see it.
#[derive(Clone)]
pub struct Gpu {
    pub device: ID3D11Device,
    pub context: ID3D11DeviceContext,
    /// The same device, for Windows.Graphics.Capture.
    pub winrt: IDirect3DDevice,
    /// The adapter's name, e.g. "NVIDIA GeForce RTX 4080".
    pub adapter: String,
    /// Identifies the adapter to Media Foundation, to pick its encoder.
    pub luid: LUID,
}

// D3D11 devices are free-threaded, and multithread protection is on for the immediate context.
unsafe impl Send for Gpu {}
unsafe impl Sync for Gpu {}

pub(crate) fn win(what: &'static str) -> impl Fn(windows::core::Error) -> String {
    move |e| format!("{what}: {e}")
}

struct Adapter {
    adapter: IDXGIAdapter,
    name: String,
    monitors: Vec<HMONITOR>,
}

fn adapters() -> Result<Vec<Adapter>, String> {
    let factory: IDXGIFactory1 =
        unsafe { CreateDXGIFactory1() }.map_err(win("couldn't create a DXGI factory"))?;
    let mut list = Vec::new();
    // EnumAdapters1 ends with DXGI_ERROR_NOT_FOUND.
    for i in 0.. {
        let Ok(adapter) = (unsafe { factory.EnumAdapters1(i) }) else {
            break;
        };
        let desc = unsafe { adapter.GetDesc1() }.map_err(win("couldn't describe an adapter"))?;
        let len = desc.Description.iter().position(|&c| c == 0).unwrap_or(128);
        let mut monitors = Vec::new();
        for j in 0.. {
            let Ok(output) = (unsafe { adapter.EnumOutputs(j) }) else {
                break;
            };
            if let Ok(desc) = unsafe { output.GetDesc() } {
                monitors.push(desc.Monitor);
            }
        }
        list.push(Adapter {
            adapter: adapter.cast().map_err(win("adapter"))?,
            name: String::from_utf16_lossy(&desc.Description[..len]),
            monitors,
        });
    }
    Ok(list)
}

/// Which of `names` to use: the first containing `wanted` (case aside), if given; else the one
/// driving the window's monitor (`drives`); else none, for Windows' default.
fn pick(names: &[&str], drives: &[bool], wanted: Option<&str>) -> Option<usize> {
    wanted
        .map(str::to_lowercase)
        .and_then(|wanted| {
            names
                .iter()
                .position(|n| n.to_lowercase().contains(&wanted))
        })
        .or_else(|| drives.iter().position(|&d| d))
}

/// A device on the GPU driving the monitor `window` (an HWND) is on, or as [`ADAPTER_ENV`] says.
pub fn device_for_window(window: u64) -> Result<Gpu, String> {
    device_for_monitor(unsafe { MonitorFromWindow(hwnd(window), MONITOR_DEFAULTTONEAREST) })
}

/// A device on the GPU driving `monitor`, or as [`ADAPTER_ENV`] says.
pub fn device_for_monitor(monitor: HMONITOR) -> Result<Gpu, String> {
    let adapters = adapters()?;
    let names: Vec<&str> = adapters.iter().map(|a| a.name.as_str()).collect();
    let drives: Vec<bool> = adapters
        .iter()
        .map(|a| a.monitors.contains(&monitor))
        .collect();
    let wanted = std::env::var(ADAPTER_ENV).ok();
    let chosen = pick(&names, &drives, wanted.as_deref()).map(|i| &adapters[i]);
    create(chosen.map(|a| &a.adapter))
}

/// A device on Windows' default GPU, or as [`ADAPTER_ENV`] says: for work that isn't tied to a
/// window.
pub fn default_device() -> Result<Gpu, String> {
    let adapters = adapters()?;
    let names: Vec<&str> = adapters.iter().map(|a| a.name.as_str()).collect();
    let wanted = std::env::var(ADAPTER_ENV).ok();
    let chosen = pick(&names, &vec![false; names.len()], wanted.as_deref()).map(|i| &adapters[i]);
    create(chosen.map(|a| &a.adapter))
}

fn create(adapter: Option<&IDXGIAdapter>) -> Result<Gpu, String> {
    let (mut device, mut context) = (None, None);
    unsafe {
        D3D11CreateDevice(
            adapter,
            // With an adapter given, the driver type has to be "unknown".
            if adapter.is_some() {
                D3D_DRIVER_TYPE_UNKNOWN
            } else {
                D3D_DRIVER_TYPE_HARDWARE
            },
            HMODULE::default(),
            // BGRA for capture and drawing; video for the video processor and encoder.
            D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
            Some(&[D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0]),
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut context),
        )
    }
    .map_err(win("couldn't create a Direct3D 11 device"))?;
    let (device, context): (ID3D11Device, ID3D11DeviceContext) = device
        .zip(context)
        .ok_or("Direct3D 11 returned no device")?;

    // Capture's callbacks, the video thread and the encoder all use the immediate context.
    let multithread: ID3D11Multithread = context.cast().map_err(win("ID3D11Multithread"))?;
    unsafe {
        let _ = multithread.SetMultithreadProtected(true);
    }

    let dxgi: IDXGIDevice = device.cast().map_err(win("IDXGIDevice"))?;
    let desc = unsafe { dxgi.GetAdapter().and_then(|a| a.GetDesc()) }
        .map_err(win("couldn't describe the device's adapter"))?;
    let len = desc.Description.iter().position(|&c| c == 0).unwrap_or(128);
    let winrt = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi) }
        .and_then(|inspectable| inspectable.cast::<IDirect3DDevice>())
        .map_err(win("couldn't wrap the device for Windows.Graphics.Capture"))?;
    Ok(Gpu {
        device,
        context,
        winrt,
        adapter: String::from_utf16_lossy(&desc.Description[..len]),
        luid: desc.AdapterLuid,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_monitors_adapter_unless_told_otherwise() {
        let names = ["Intel(R) Graphics", "NVIDIA GeForce RTX 5090 Laptop GPU"];
        assert_eq!(pick(&names, &[false, true], None), Some(1));
        assert_eq!(pick(&names, &[true, false], None), Some(0));
        // Asked for by name, case aside.
        assert_eq!(pick(&names, &[false, true], Some("intel")), Some(0));
        // A name that matches nothing falls back to the monitor's.
        assert_eq!(pick(&names, &[false, true], Some("radeon")), Some(1));
        // No adapter drives the monitor (e.g. a remote session): Windows' default.
        assert_eq!(pick(&names, &[false, false], None), None);
    }
}
