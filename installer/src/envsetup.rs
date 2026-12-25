//! Optional environment actions: installing WebView2 / Ollama via their official
//! bootstrappers and starting a local Ollama daemon. Used by both the GUI worker
//! threads and silent installs.

use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{HANDLE, HWND};
use windows::Win32::Security::Cryptography::{CERT_NAME_SIMPLE_DISPLAY_TYPE, CertGetNameStringW};
use windows::Win32::Security::WinTrust::{
    WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA, WINTRUST_DATA_0, WINTRUST_FILE_INFO,
    WTD_CHOICE_FILE, WTD_REVOCATION_CHECK_NONE, WTD_REVOKE_NONE, WTD_STATEACTION_CLOSE,
    WTD_STATEACTION_VERIFY, WTD_UI_NONE, WTHelperGetProvSignerFromChain,
    WTHelperProvDataFromStateData, WinVerifyTrust,
};
use windows::core::PCWSTR;

use crate::detect::{detect_webview2, find_ollama_exe, probe_ollama};
use crate::download::{download_file, download_progress_text};
use crate::log::log;
use crate::paths::{
    OLLAMA_DOWNLOAD_PAGE, OLLAMA_INSTALLER_URL, WEBVIEW2_BOOTSTRAPPER_URL, fresh_temp_work_dir,
};
use crate::win::wide;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const FILE_SHARE_READ: u32 = 0x0000_0001;

/// SEC-10: the publishers whose installers the setup is allowed to start.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrustedPublisher {
    /// Microsoft Edge WebView2 Evergreen bootstrapper.
    Microsoft,
    /// Ollama's official Windows installer.
    Ollama,
}

impl TrustedPublisher {
    fn matches(self, signer: &str) -> bool {
        let signer = signer.trim();
        match self {
            TrustedPublisher::Microsoft => signer.eq_ignore_ascii_case("Microsoft Corporation"),
            TrustedPublisher::Ollama => {
                let lower = signer.to_ascii_lowercase();
                lower == "ollama" || lower == "ollama inc." || lower.starts_with("ollama ")
            }
        }
    }
}

fn verify_authenticode(path: &Path, publisher: TrustedPublisher) -> Result<(), String> {
    let path_w = wide(&path.to_string_lossy());
    let mut file_info = WINTRUST_FILE_INFO {
        cbStruct: std::mem::size_of::<WINTRUST_FILE_INFO>() as u32,
        pcwszFilePath: PCWSTR(path_w.as_ptr()),
        hFile: HANDLE::default(),
        pgKnownSubject: std::ptr::null_mut(),
    };
    let mut data = WINTRUST_DATA {
        cbStruct: std::mem::size_of::<WINTRUST_DATA>() as u32,
        dwUIChoice: WTD_UI_NONE,
        fdwRevocationChecks: WTD_REVOKE_NONE,
        dwUnionChoice: WTD_CHOICE_FILE,
        Anonymous: WINTRUST_DATA_0 {
            pFile: &mut file_info,
        },
        dwStateAction: WTD_STATEACTION_VERIFY,
        dwProvFlags: WTD_REVOCATION_CHECK_NONE,
        ..Default::default()
    };
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    let close = |data: &mut WINTRUST_DATA, action: &mut windows::core::GUID| {
        data.dwStateAction = WTD_STATEACTION_CLOSE;
        unsafe {
            let _ = WinVerifyTrust(
                HWND::default(),
                action,
                data as *mut WINTRUST_DATA as *mut core::ffi::c_void,
            );
        }
    };
    let status = unsafe {
        WinVerifyTrust(
            HWND::default(),
            &mut action,
            &mut data as *mut WINTRUST_DATA as *mut core::ffi::c_void,
        )
    };
    if status != 0 {
        close(&mut data, &mut action);
        return Err(format!(
            "not signed by a trusted publisher (WinVerifyTrust 0x{:08X})",
            status as u32
        ));
    }
    let signer = unsafe {
        let prov = WTHelperProvDataFromStateData(data.hWVTStateData);
        if prov.is_null() {
            Err("could not read signer information".to_string())
        } else {
            let sgnr = WTHelperGetProvSignerFromChain(prov, 0, false, 0);
            if sgnr.is_null() || (*sgnr).csCertChain == 0 || (*sgnr).pasCertChain.is_null() {
                Err("could not read signer certificate".to_string())
            } else {
                let cert = (*(*sgnr).pasCertChain).pCert;
                if cert.is_null() {
                    Err("could not read signer certificate".to_string())
                } else {
                    let len =
                        CertGetNameStringW(cert, CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, None, None);
                    if len <= 1 {
                        Err("signer certificate has no name".to_string())
                    } else {
                        let mut buf = vec![0u16; len as usize];
                        CertGetNameStringW(
                            cert,
                            CERT_NAME_SIMPLE_DISPLAY_TYPE,
                            0,
                            None,
                            Some(&mut buf),
                        );
                        Ok(crate::win::from_wide(&buf))
                    }
                }
            }
        }
    };
    close(&mut data, &mut action);
    let signer = signer?;
    if publisher.matches(&signer) {
        Ok(())
    } else {
        Err(format!(
            "signed by '{signer}', not by the expected publisher"
        ))
    }
}

/// SEC-10: verify both the executable header and the Authenticode signature + signer
/// name before an installer downloaded by setup is ever started.
fn verify_downloaded_exe(
    path: &Path,
    label: &str,
    publisher: TrustedPublisher,
) -> Result<(), String> {
    let mut magic = [0u8; 2];
    let ok = std::fs::File::open(path)
        .and_then(|mut f| std::io::Read::read_exact(&mut f, &mut magic))
        .is_ok()
        && &magic == b"MZ";
    if !ok {
        let _ = std::fs::remove_file(path);
        return Err(format!(
            "{label} download did not produce a Windows executable"
        ));
    }
    if let Err(err) = verify_authenticode(path, publisher) {
        let _ = std::fs::remove_file(path);
        log(&format!("{label} download rejected: {err}"));
        return Err(format!(
            "{label} installer failed its digital signature check: {err}"
        ));
    }
    Ok(())
}

/// SEC-10: keep the downloaded file readable for CreateProcess but not writable or
/// deletable by another process while it is checked and started.
fn lock_against_writes(path: &Path) -> Result<std::fs::File, String> {
    std::fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(path)
        .map_err(|e| format!("Could not lock {}: {e}", path.display()))
}

fn cleanup_download(path: &Path) {
    let _ = std::fs::remove_file(path);
    if let Some(parent) = path.parent() {
        let _ = std::fs::remove_dir(parent);
    }
}

pub fn webview2_bootstrapper_path() -> PathBuf {
    fresh_temp_work_dir().join("MicrosoftEdgeWebview2Setup.exe")
}

pub fn ollama_installer_path() -> PathBuf {
    fresh_temp_work_dir().join("OllamaSetup.exe")
}

/// Download Microsoft's Evergreen WebView2 bootstrapper and run it silently.
pub fn install_webview2(url: &str, progress: &dyn Fn(String)) -> Result<(), String> {
    let url = if url.trim().is_empty() {
        WEBVIEW2_BOOTSTRAPPER_URL
    } else {
        url
    };
    if detect_webview2().installed {
        return Ok(());
    }
    log(&format!(
        "WebView2 missing; downloading bootstrapper from {url}"
    ));
    let dest = webview2_bootstrapper_path();
    progress("Downloading WebView2 Runtime…".to_string());
    download_file(url, &dest, &|done, total| {
        progress(download_progress_text(done, total));
    })
    .map_err(|e| {
        let msg = format!("WebView2 download failed: {e}");
        log(&msg);
        msg
    })?;
    verify_downloaded_exe(&dest, "WebView2", TrustedPublisher::Microsoft)?;
    let lock = lock_against_writes(&dest)?;

    progress("Installing WebView2 Runtime…".to_string());
    log("Running WebView2 Evergreen bootstrapper: /silent /install");
    let status_result = Command::new(&dest)
        .args(["/silent", "/install"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    drop(lock);
    cleanup_download(&dest);
    let status = status_result.map_err(|e| {
        let msg = format!("Could not start WebView2 bootstrapper: {e}");
        log(&msg);
        msg
    })?;
    log(&format!("WebView2 bootstrapper exited with {status}"));

    let check = detect_webview2();
    if check.installed {
        log(&format!(
            "WebView2 installed: {}",
            check.version.as_deref().unwrap_or("detected")
        ));
        Ok(())
    } else {
        let msg = format!(
            "The WebView2 installer exited ({status}) but the runtime is still not detected. Install it from {WEBVIEW2_BOOTSTRAPPER_URL} and click Re-check."
        );
        log(&msg);
        Err(msg)
    }
}

/// Download Ollama's official Windows installer and run it silently (Inno Setup).
pub fn install_ollama(url: &str, progress: &dyn Fn(String)) -> Result<(), String> {
    let url = if url.trim().is_empty() {
        OLLAMA_INSTALLER_URL
    } else {
        url
    };
    if find_ollama_exe().is_some() || probe_ollama().is_some() {
        return Ok(());
    }
    log(&format!("Ollama missing; downloading installer from {url}"));
    let dest = ollama_installer_path();
    progress("Downloading Ollama…".to_string());
    download_file(url, &dest, &|done, total| {
        progress(download_progress_text(done, total));
    })
    .map_err(|e| {
        let msg = format!("Ollama download failed: {e}");
        log(&msg);
        msg
    })?;
    verify_downloaded_exe(&dest, "Ollama", TrustedPublisher::Ollama)?;
    let lock = lock_against_writes(&dest)?;

    progress("Installing Ollama…".to_string());
    log("Running Ollama installer: /VERYSILENT /SUPPRESSMSGBOXES /NORESTART");
    let status_result = Command::new(&dest)
        .args(["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    drop(lock);
    cleanup_download(&dest);
    let status = status_result.map_err(|e| {
        let msg = format!("Could not start Ollama installer: {e}");
        log(&msg);
        msg
    })?;
    log(&format!("Ollama installer exited with {status}"));

    if find_ollama_exe().is_some() {
        log("Ollama installed");
        Ok(())
    } else {
        let msg = format!(
            "The Ollama installer exited ({status}) but Ollama was not found. Download it from {OLLAMA_DOWNLOAD_PAGE} and click Re-check."
        );
        log(&msg);
        Err(msg)
    }
}

/// Spawn `ollama.exe serve` in the background and wait briefly for the daemon to
/// answer on 127.0.0.1:11434.
pub fn start_ollama(progress: &dyn Fn(String)) -> Result<(), String> {
    if probe_ollama().is_some() {
        return Ok(());
    }
    let exe = find_ollama_exe().ok_or_else(|| "Ollama is not installed.".to_string())?;
    progress("Starting Ollama…".to_string());
    log(&format!("Starting Ollama daemon: {} serve", exe.display()));
    let mut cmd = Command::new(&exe);
    cmd.arg("serve")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW);
    match cmd.spawn() {
        Ok(child) => {
            // Dropping the Child handle leaves the daemon running on Windows.
            drop(child);
        }
        Err(e) => {
            let msg = format!("Could not start Ollama: {e}");
            log(&msg);
            return Err(msg);
        }
    }
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if probe_ollama().is_some() {
            log("Ollama daemon is responding");
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    let msg = "Ollama was started but the daemon has not answered on 127.0.0.1:11434 yet. Give it a moment and click Re-check.".to_string();
    log(&msg);
    Err(msg)
}

/// Silent install: install WebView2 automatically when missing (unless disabled).
/// Returns true if a WebView2 install was attempted.
pub fn ensure_webview2_silent(url: &str) -> Result<(), String> {
    if detect_webview2().installed {
        log("WebView2: detected");
        return Ok(());
    }
    log("WebView2: not detected; installing the Evergreen runtime");
    install_webview2(url, &|msg| log(&format!("WebView2: {msg}")))
}

/// Silent install: optionally install Ollama, otherwise log guidance.
pub fn ensure_ollama_silent(url: &str, install: bool) -> Result<(), String> {
    if find_ollama_exe().is_some() || probe_ollama().is_some() {
        log("Ollama: detected");
    } else if install {
        log("Ollama: not detected; installing");
        install_ollama(url, &|msg| log(&format!("Ollama: {msg}")))?;
    } else {
        log(&format!(
            "Ollama: not detected (optional). Install from {OLLAMA_DOWNLOAD_PAGE} for local models; Slate can also use cloud providers."
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn publisher_names_match_only_the_expected_signer() {
        assert!(TrustedPublisher::Microsoft.matches("Microsoft Corporation"));
        assert!(!TrustedPublisher::Microsoft.matches("Microsoft"));
        assert!(!TrustedPublisher::Microsoft.matches("Ollama"));
        assert!(TrustedPublisher::Ollama.matches("Ollama"));
        assert!(TrustedPublisher::Ollama.matches("Ollama Inc."));
        assert!(!TrustedPublisher::Ollama.matches("Microsoft Corporation"));
        assert!(!TrustedPublisher::Ollama.matches("Not Ollama"));
    }

    #[test]
    fn unsigned_mz_file_is_rejected() {
        let dir = fresh_temp_work_dir();
        std::fs::create_dir_all(&dir).unwrap();
        let fake = dir.join("unsigned.exe");
        let mut bytes = b"MZnot-a-real-installer".to_vec();
        bytes.resize(2048, 0);
        std::fs::write(&fake, &bytes).unwrap();
        let err = verify_downloaded_exe(&fake, "Test", TrustedPublisher::Microsoft).unwrap_err();
        assert!(err.contains("signature"), "unexpected error: {err}");
        assert!(!fake.exists(), "rejected download must be removed");
        let _ = std::fs::remove_dir(&dir);
    }
}
