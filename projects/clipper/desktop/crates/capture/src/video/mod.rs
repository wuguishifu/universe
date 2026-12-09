//! Video, captured in-process: Windows.Graphics.Capture frames ([`capture`]), when they're sent
//! to the encoder ([`pacer`]), converted for it on the GPU ([`convert`]) and encoded to H.264
//! ([`encode`], [`h264`]). While the window is minimized, the video shows a card instead
//! ([`card`]).

pub mod capture;
pub mod card;
pub mod convert;
pub mod encode;
pub mod h264;
pub mod pacer;
pub mod thumbnail;
