//! Clipper's capture engine, kept apart from the Tauri app so it can be tested and benchmarked
//! without a UI.
//!
//! [`Recorder`] keeps the last few minutes of one window's or the desktop's video ([`video`])
//! and an audio track per source ([`audio`], [`audio_encode`]) in memory, encoded, each stream in
//! its own [`ReplayBuffer`] on one shared clock, and writes clips from them as MP4s ([`mux`]),
//! with a loudness-normalized Mix of the tracks first ([`mix`]). [`cut`] cuts part of a clip into
//! a new one without decoding it. [`proxy`] makes the small copy of a recording Gemini watches.

pub mod audio;
pub mod audio_encode;
mod buffer;
pub mod cut;
pub mod d3d;
pub mod mix;
pub mod mux;
mod process;
pub mod proxy;
mod recorder;
mod source;
mod time;
pub mod video;
pub mod voice;
mod window_list;

pub use audio::{
    AudioApp, AudioSource, InputDevice, Levels, TrackState, TrackStates, list_audio_apps,
    list_input_devices,
};
pub use buffer::{Packet, ReplayBuffer};
pub use process::process_alive;
pub use recorder::{Recorder, RecorderConfig, RecorderStatus};
pub use source::CaptureSource;
pub use time::Timestamp;
pub use video::pacer::VideoState;
pub use window_list::{
    WindowInfo, client_area, foreground_pid, list_windows, window_exists, window_minimized,
};
