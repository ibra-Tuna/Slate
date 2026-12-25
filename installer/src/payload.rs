//! The Slate application payload embedded into SlateSetup.exe at build time.
//!
//! `build.rs` copies the built `slate.exe` into `$OUT_DIR/payload.bin`. Debug/test
//! builds may embed a stub so the crate compiles before the app is built; runtime
//! checks `payload_valid()` before installing.

pub static PAYLOAD: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/payload.bin"));
/// Microsoft DirectML runtime DLL copied beside `slate.exe` for the ONNX voice engines.
pub static DIRECTML: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/directml.bin"));
/// Slate's MIT licence, installed beside `slate.exe` (DATA-3).
pub static LICENSE_TEXT: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/license.bin"));
/// Generated third-party licence and attribution notices, installed beside `slate.exe` (DATA-3).
pub static THIRD_PARTY_NOTICES: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/notices.bin"));

pub const VERSION: &str = env!("SLATE_APP_VERSION");
pub const EMBEDDED: bool = matches!(env!("SLATE_PAYLOAD_EMBEDDED").as_bytes(), b"1");
pub const DIRECTML_EMBEDDED: bool = matches!(env!("SLATE_DIRECTML_EMBEDDED").as_bytes(), b"1");

/// True when a real DirectML runtime DLL is embedded.
pub fn directml_valid() -> bool {
    DIRECTML_EMBEDDED && DIRECTML.len() > 10_000 && DIRECTML.starts_with(b"MZ")
}

/// True when a real Slate executable is embedded (not the compile-time dev stub).
pub fn payload_valid() -> bool {
    EMBEDDED
        && PAYLOAD.len() > 1024
        && PAYLOAD.starts_with(b"MZ")
        && !PAYLOAD.starts_with(b"MZSLATE-STUB")
}

/// Human-readable size of the embedded payload, e.g. "15.0 MB".
pub fn payload_size_display() -> String {
    if !EMBEDDED {
        return "no payload".to_string();
    }
    let mb = PAYLOAD.len() as f64 / (1024.0 * 1024.0);
    format!("{mb:.1} MB")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn payload_is_either_real_or_marked_stub() {
        if payload_valid() {
            assert!(PAYLOAD.starts_with(b"MZ"));
            assert!(PAYLOAD.len() > 1024);
        } else {
            assert!(!EMBEDDED || PAYLOAD.starts_with(b"MZSLATE-STUB"));
        }
    }

    #[test]
    fn version_is_not_empty() {
        assert!(!VERSION.is_empty());
    }

    #[test]
    fn directml_is_either_real_dll_or_empty_stub() {
        if directml_valid() {
            assert!(DIRECTML.starts_with(b"MZ"));
            assert!(DIRECTML.len() > 10_000);
        } else {
            assert!(!DIRECTML_EMBEDDED || DIRECTML.is_empty());
        }
    }
}
