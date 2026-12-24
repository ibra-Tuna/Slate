//! Optional environment actions: installing WebView2 / Ollama via their official
//! bootstrappers and starting a local Ollama daemon. Used by both the GUI worker
//! threads and silent installs.

use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use crate::detect::{detect_webview2, find_ollama_exe, probe_ollama};
use crate::download::{download_file, download_progress_text};
use crate::log::log;
use crate::paths::{
    OLLAMA_DOWNLOAD_PAGE, OLLAMA_INSTALLER_URL, WEBVIEW2_BOOTSTRAPPER_URL, temp_work_dir,
};
use std::path::Path;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn verify_downloaded_exe(path: &Path, label: &str) -> Result<(), String> {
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
    Ok(())
}

pub fn webview2_bootstrapper_path() -> PathBuf {
    temp_work_dir().join("MicrosoftEdgeWebview2Setup.exe")
}

pub fn ollama_installer_path() -> PathBuf {
    temp_work_dir().join("OllamaSetup.exe")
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
    verify_downloaded_exe(&dest, "WebView2")?;

    progress("Installing WebView2 Runtime…".to_string());
    log("Running WebView2 Evergreen bootstrapper: /silent /install");
    let status_result = Command::new(&dest).args(["/silent", "/install"]).status();
    let _ = std::fs::remove_file(&dest);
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
    verify_downloaded_exe(&dest, "Ollama")?;

    progress("Installing Ollama…".to_string());
    log("Running Ollama installer: /VERYSILENT /SUPPRESSMSGBOXES /NORESTART");
    let status_result = Command::new(&dest)
        .args(["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"])
        .status();
    let _ = std::fs::remove_file(&dest);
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
