//! Slate custom Windows bootstrapper library.
//!
//! This crate implements the branded `SlateSetup.exe`: a Win32/GDI+ installer UI,
//! prerequisite detection (WebView2 Evergreen, Ollama), per-user installation,
//! shortcuts, Add/Remove Programs registration, upgrades, clean uninstall and
//! silent/automation modes. The Slate app binary is embedded as a payload.

#![cfg(windows)]

pub mod canvas;
pub mod cli;
pub mod credentials;
pub mod detect;
pub mod download;
pub mod envsetup;
pub mod install;
pub mod log;
pub mod paths;
pub mod payload;
pub mod registry;
pub mod shortcuts;
pub mod ui;
pub mod win;
