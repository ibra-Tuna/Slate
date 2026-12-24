//! Small Windows interop helpers shared by the installer modules.

use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::path::PathBuf;
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::UI::Shell::{KNOWN_FOLDER_FLAG, SHGetKnownFolderPath, ShellExecuteW};
use windows::Win32::UI::WindowsAndMessaging::{SW_SHOWNORMAL, ShowWindow};
use windows::core::GUID;
use windows::core::{PCWSTR, PWSTR};

/// NUL-terminated UTF-16 for Win32 wide-string APIs.
pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Decode a NUL-terminated UTF-16 buffer into a String.
pub fn from_wide(buf: &[u16]) -> String {
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    OsString::from_wide(&buf[..end])
        .to_string_lossy()
        .into_owned()
}

/// Resolve a Windows known folder (FOLDERID_*) to a PathBuf.
pub fn known_folder(id: &GUID) -> Result<PathBuf, String> {
    unsafe {
        let raw: PWSTR = SHGetKnownFolderPath(id, KNOWN_FOLDER_FLAG(0), None)
            .map_err(|e| format!("known folder: {e}"))?;
        let s = raw
            .to_string()
            .map_err(|e| format!("known folder string: {e}"))?;
        CoTaskMemFree(Some(raw.0 as *const _));
        Ok(PathBuf::from(s))
    }
}

/// Open a URL or file with the user's default handler (non-blocking).
pub fn shell_open(hwnd: Option<HWND>, target: &str) -> Result<(), String> {
    let op = wide("open");
    let file = wide(target);
    let result = unsafe {
        ShellExecuteW(
            hwnd,
            PCWSTR(op.as_ptr()),
            PCWSTR(file.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    // ShellExecuteW returns a value > 32 on success.
    if result.0 as usize > 32 {
        Ok(())
    } else {
        Err(format!(
            "ShellExecuteW failed for {target} (code {})",
            result.0 as usize
        ))
    }
}

/// Hide the console window of a child process (best-effort).
pub fn hide_console_window(hwnd: HWND) {
    unsafe {
        let _ = ShowWindow(hwnd, windows::Win32::UI::WindowsAndMessaging::SW_HIDE);
    }
}
