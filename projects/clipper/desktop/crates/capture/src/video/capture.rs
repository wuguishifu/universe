//! Windows.Graphics.Capture of one window or a whole monitor, on the device from [`crate::d3d`].
//!
//! The frame pool is free-threaded: frames arrive on a system thread, which keeps only the
//! newest and signals an event, so the video thread can wait for "a frame or the next deadline"
//! (see [`Capture::wait`]) with a high-resolution timer rather than polling.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use windows::Foundation::{TimeSpan, TypedEventHandler};
use windows::Graphics::Capture::{
    Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession,
};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Graphics::SizeInt32;
use windows::Win32::Foundation::{CloseHandle, HANDLE, RECT, WAIT_OBJECT_0};
use windows::Win32::Graphics::Direct3D11::ID3D11Texture2D;
use windows::Win32::Graphics::Gdi::HMONITOR;
use windows::Win32::System::Threading::{
    CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, CreateEventW, CreateWaitableTimerExW, INFINITE,
    SetEvent, SetWaitableTimer, TIMER_ALL_ACCESS, WaitForMultipleObjects,
};
use windows::Win32::System::WinRT::Direct3D11::IDirect3DDxgiInterfaceAccess;
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
use windows::core::{IInspectable, Interface};

use crate::Timestamp;
use crate::d3d::{Gpu, win};
use crate::video::convert::crop;
use crate::window_list::{client_area, hwnd};

const FORMAT: DirectXPixelFormat = DirectXPixelFormat::B8G8R8A8UIntNormalized;
/// One frame held as the newest while the window draws the next.
const BUFFERS: i32 = 2;

/// A frame from the window or monitor, held (and so kept out of the pool) until it's dropped.
pub struct Frame {
    /// BGRA, the frame pool's size: the window's content is in its top-left `content` corner.
    pub texture: ID3D11Texture2D,
    /// When it was captured, on the [`Timestamp`] clock.
    pub pts: Timestamp,
    /// The window's size in this frame.
    pub content: (u32, u32),
    /// The part of `texture` to encode: a window's client area, without its title bar and
    /// borders (see [`crate::video::convert::crop`]), or all of a monitor.
    pub area: RECT,
    _frame: Direct3D11CaptureFrame,
}

/// An event or timer handle, closed on drop.
struct Handle(HANDLE);

// Kernel handles can be used from any thread.
unsafe impl Send for Handle {}
unsafe impl Sync for Handle {}

impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

/// What the capture callbacks share with the video thread.
struct Shared {
    newest: Mutex<Option<Direct3D11CaptureFrame>>,
    /// Signalled when a frame arrives or the window closes. Auto-reset.
    arrived: Handle,
    closed: AtomicBool,
    /// The frame pool's size, which follows the window's.
    size: Mutex<SizeInt32>,
    /// How many times the pool was resized to follow the window.
    resizes: Mutex<u32>,
}

/// The WinRT device, for recreating the pool from the frame callback.
struct Device(IDirect3DDevice);

// The device is free-threaded (D3D11 with multithread protection, see crate::d3d).
unsafe impl Send for Device {}
unsafe impl Sync for Device {}

impl Device {
    /// Through a method, so a closure captures the whole (Send) wrapper, not just the field.
    fn get(&self) -> &IDirect3DDevice {
        &self.0
    }
}

pub struct Capture {
    /// The window captured, to crop its frames to its client area; `None` for a monitor.
    window: Option<u64>,
    shared: Arc<Shared>,
    timer: Handle,
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    item: GraphicsCaptureItem,
    frame_token: i64,
    closed_token: i64,
}

/// What [`Capture::wait`] woke up for.
#[derive(Debug, PartialEq, Eq)]
pub enum Wake {
    /// A frame arrived (or the window closed).
    Frame,
    Deadline,
}

fn interop() -> Result<IGraphicsCaptureItemInterop, String> {
    windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()
        .map_err(win("Windows.Graphics.Capture isn't available"))
}

impl Capture {
    /// Starts capturing `window` (an HWND) at up to `fps` frames a second.
    pub fn start_window(gpu: &Gpu, window: u64, fps: u32) -> Result<Self, String> {
        let item: GraphicsCaptureItem = unsafe { interop()?.CreateForWindow(hwnd(window)) }
            .map_err(win("couldn't capture the window"))?;
        Self::start(gpu, item, Some(window), fps)
    }

    /// Starts capturing everything on `monitor`, at up to `fps` frames a second.
    pub fn start_monitor(gpu: &Gpu, monitor: HMONITOR, fps: u32) -> Result<Self, String> {
        let item: GraphicsCaptureItem = unsafe { interop()?.CreateForMonitor(monitor) }
            .map_err(win("couldn't capture the monitor"))?;
        Self::start(gpu, item, None, fps)
    }

    fn start(
        gpu: &Gpu,
        item: GraphicsCaptureItem,
        window: Option<u64>,
        fps: u32,
    ) -> Result<Self, String> {
        let size = item
            .Size()
            .map_err(win("couldn't read the window's size"))?;
        let pool =
            Direct3D11CaptureFramePool::CreateFreeThreaded(&gpu.winrt, FORMAT, BUFFERS, size)
                .map_err(win("couldn't create the frame pool"))?;
        let session = pool
            .CreateCaptureSession(&item)
            .map_err(win("couldn't create the capture session"))?;

        let arrived = unsafe { CreateEventW(None, false, false, None) }
            .map_err(win("couldn't create an event"))?;
        let timer = unsafe {
            CreateWaitableTimerExW(
                None,
                None,
                CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,
                TIMER_ALL_ACCESS.0,
            )
        }
        .map_err(win("couldn't create a timer"))?;
        let shared = Arc::new(Shared {
            newest: Mutex::default(),
            arrived: Handle(arrived),
            closed: AtomicBool::new(false),
            size: Mutex::new(size),
            resizes: Mutex::new(0),
        });

        let frame_token = {
            let (shared, device) = (shared.clone(), Device(gpu.winrt.clone()));
            pool.FrameArrived(
                &TypedEventHandler::<Direct3D11CaptureFramePool, IInspectable>::new(
                    move |pool, _| {
                        let Some(pool) = pool.as_ref() else {
                            return Ok(());
                        };
                        let frame = pool.TryGetNextFrame()?;
                        // The window was resized: later frames come at its new size. This one is
                        // still the old size, with the content cropped or padded.
                        let content = frame.ContentSize()?;
                        let mut size = shared.size.lock().unwrap();
                        if content != *size {
                            pool.Recreate(device.get(), FORMAT, BUFFERS, content)?;
                            *size = content;
                            *shared.resizes.lock().unwrap() += 1;
                        }
                        drop(size);
                        // The frame before, if the video thread didn't take it, goes back to the
                        // pool: only the newest matters.
                        *shared.newest.lock().unwrap() = Some(frame);
                        unsafe { SetEvent(shared.arrived.0) }
                    },
                ),
            )
            .map_err(win("couldn't subscribe to frames"))?
        };
        let closed_token = {
            let shared = shared.clone();
            item.Closed(
                &TypedEventHandler::<GraphicsCaptureItem, IInspectable>::new(move |_, _| {
                    shared.closed.store(true, Ordering::Relaxed);
                    unsafe { SetEvent(shared.arrived.0) }
                }),
            )
            .map_err(win("couldn't subscribe to the window closing"))?
        };

        // No yellow border around the window. (Windows 11; older versions always draw one.)
        let _ = session.SetIsBorderRequired(false);
        let _ = session.SetIsCursorCaptureEnabled(true);
        // Fewer frames from a game drawing faster than `fps` (Windows 11 24H2). Half the
        // interval, not all of it: at a whole interval, a window drawing at exactly `fps` has
        // every other frame land a little early, and gets half its frames. The pacer drops what's
        // still too fast.
        let _ = session.SetMinUpdateInterval(TimeSpan {
            Duration: Timestamp::TICKS_PER_SECOND / i64::from(fps.max(1)) / 2,
        });
        session
            .StartCapture()
            .map_err(win("couldn't start capturing"))?;

        Ok(Self {
            window,
            shared,
            timer: Handle(timer),
            pool,
            session,
            item,
            frame_token,
            closed_token,
        })
    }

    /// The newest frame since the last call, if one arrived.
    pub fn take_frame(&self) -> Result<Option<Frame>, String> {
        let Some(frame) = self.shared.newest.lock().unwrap().take() else {
            return Ok(None);
        };
        let texture = frame
            .Surface()
            .and_then(|surface| surface.cast::<IDirect3DDxgiInterfaceAccess>())
            .and_then(|access| unsafe { access.GetInterface::<ID3D11Texture2D>() })
            .map_err(win("couldn't read a frame's texture"))?;
        let pts = Timestamp(
            frame
                .SystemRelativeTime()
                .map_err(win("couldn't read a frame's time"))?
                .Duration,
        );
        let content = frame
            .ContentSize()
            .map_err(win("couldn't read a frame's size"))?;
        let content = (content.Width.max(0) as u32, content.Height.max(0) as u32);
        Ok(Some(Frame {
            texture,
            pts,
            content,
            area: crop(self.window.and_then(client_area), content),
            _frame: frame,
        }))
    }

    /// Waits until a frame arrives (or the window closes), or until `deadline`.
    pub fn wait(&self, deadline: Option<Timestamp>) -> Result<Wake, String> {
        let handles = match deadline {
            Some(deadline) => {
                let ahead = deadline.0 - Timestamp::now().0;
                if ahead <= 0 {
                    return Ok(Wake::Deadline);
                }
                // Negative: relative to now, in 100ns units.
                let due = -ahead;
                unsafe { SetWaitableTimer(self.timer.0, &due, 0, None, None, false) }
                    .map_err(win("couldn't set the timer"))?;
                vec![self.shared.arrived.0, self.timer.0]
            }
            None => vec![self.shared.arrived.0],
        };
        let woke = unsafe { WaitForMultipleObjects(&handles, false, INFINITE) };
        Ok(if woke == WAIT_OBJECT_0 {
            Wake::Frame
        } else {
            Wake::Deadline
        })
    }

    /// Whether the window closed. Nothing more will come from it.
    pub fn closed(&self) -> bool {
        self.shared.closed.load(Ordering::Relaxed)
    }

    /// The window's current size, as the frame pool follows it.
    pub fn size(&self) -> (u32, u32) {
        let size = *self.shared.size.lock().unwrap();
        (size.Width.max(0) as u32, size.Height.max(0) as u32)
    }

    /// How many times the window was resized while being captured.
    pub fn resizes(&self) -> u32 {
        *self.shared.resizes.lock().unwrap()
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        let _ = self.pool.RemoveFrameArrived(self.frame_token);
        let _ = self.item.RemoveClosed(self.closed_token);
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}
