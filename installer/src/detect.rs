//! Runtime environment detection: WebView2 Evergreen runtime, Ollama (binary,
//! service/startup and reachable daemon), existing Slate installation and version
//! comparison helpers.

use std::cmp::Ordering;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::paths::{
    APP_EXE, ARP_SUBKEY, OLLAMA_DAEMON_ADDR, WEBVIEW2_CLIENT_GUID, default_install_dir,
};
use crate::registry;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WebView2Status {
    pub installed: bool,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OllamaStatus {
    pub exe: Option<PathBuf>,
    pub service_installed: bool,
    pub running: bool,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct InstallInfo {
    pub version: Option<String>,
    pub install_location: Option<PathBuf>,
    pub uninstall_string: Option<String>,
}

fn webview2_version_valid(pv: &str) -> bool {
    let v = pv.trim();
    !v.is_empty() && v != "0.0.0.0"
}

/// Microsoft's documented registry detection for the Evergreen WebView2 Runtime.
pub fn detect_webview2() -> WebView2Status {
    let key = format!(r"Software\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_CLIENT_GUID}");
    let key_wow =
        format!(r"Software\WOW6432Node\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_CLIENT_GUID}");
    let hkcu = registry::current_user();
    let hklm = registry::local_machine();
    let candidates = [
        (hkcu, key.as_str()),
        (hklm, key.as_str()),
        (hklm, key_wow.as_str()),
        (hkcu, key_wow.as_str()),
    ];
    for (root, subkey) in candidates {
        if let Some(pv) = registry::read_string(root, subkey, "pv")
            && webview2_version_valid(&pv)
        {
            return WebView2Status {
                installed: true,
                version: Some(pv),
            };
        }
    }
    WebView2Status {
        installed: false,
        version: None,
    }
}

pub fn find_ollama_exe() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(local) = crate::paths::local_app_data() {
        candidates.push(local.join("Programs").join("Ollama").join("ollama.exe"));
    }
    for var in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(pf) = std::env::var_os(var) {
            candidates.push(PathBuf::from(pf).join("Ollama").join("ollama.exe"));
        }
    }
    for c in &candidates {
        if c.is_file() {
            return Some(c.clone());
        }
    }
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            let p = dir.join("ollama.exe");
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

/// Probe `127.0.0.1:11434/api/version` with a short timeout. Returns the daemon
/// version string when reachable.
pub fn probe_ollama() -> Option<String> {
    let addr: SocketAddr = OLLAMA_DAEMON_ADDR.parse().ok()?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(250)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(250)));
    let req = format!(
        "GET /api/version HTTP/1.1\r\nHost: {OLLAMA_DAEMON_ADDR}\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(req.as_bytes()).ok()?;
    let mut buf = Vec::new();
    let mut chunk = [0u8; 1024];
    // Read the status line, headers and small JSON body; HTTP headers alone can exceed 64 bytes.
    for _ in 0..8 {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if let Some(header_end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    let body = &buf[header_end + 4..];
                    if body.contains(&b'}') || body.len() > 2048 {
                        break;
                    }
                }
            }
            Err(_) => break,
        }
    }
    if buf.is_empty() {
        return None;
    }
    let text = String::from_utf8_lossy(&buf);
    let first_line = text.lines().next().unwrap_or("");
    if !first_line.contains(" 200") {
        return None;
    }
    Some(parse_version_json(&text).unwrap_or_else(|| "unknown".to_string()))
}

/// Extract `"version": "x.y.z"` from an Ollama JSON response.
pub fn parse_version_json(text: &str) -> Option<String> {
    let key = text.find("\"version\"")?;
    let rest = &text[key + "\"version\"".len()..];
    let colon = rest.find(':')?;
    let rest = &rest[colon + 1..];
    let start = rest.find('"')? + 1;
    let end = rest[start..].find('"')? + start;
    let v = rest[start..end].trim();
    if v.is_empty() {
        None
    } else {
        Some(v.to_string())
    }
}

pub fn ollama_service_present() -> bool {
    if registry::key_exists(
        registry::local_machine(),
        r"SYSTEM\CurrentControlSet\Services\Ollama",
    ) {
        return true;
    }
    if let Some(run) = registry::read_string(
        registry::current_user(),
        r"Software\Microsoft\Windows\CurrentVersion\Run",
        "Ollama",
    ) && !run.trim().is_empty()
    {
        return true;
    }
    false
}

pub fn detect_ollama() -> OllamaStatus {
    let exe = find_ollama_exe();
    let service_installed = ollama_service_present();
    let version = probe_ollama();
    OllamaStatus {
        exe,
        service_installed,
        running: version.is_some(),
        version,
    }
}

/// Locate an existing Slate install from the per-user ARP entry (or the default
/// install folder) so upgrades can reuse the existing location and display the
/// previous version.
pub fn installed_info() -> Option<InstallInfo> {
    let version = registry::read_string(registry::current_user(), ARP_SUBKEY, "DisplayVersion");
    let loc = registry::read_string(registry::current_user(), ARP_SUBKEY, "InstallLocation")
        .map(PathBuf::from)
        .filter(|p| !p.as_os_str().is_empty());
    let uninstall = registry::read_string(registry::current_user(), ARP_SUBKEY, "UninstallString");
    let default_dir = default_install_dir().ok();
    let exe_in_loc = loc
        .as_ref()
        .map(|d| d.join(APP_EXE).is_file())
        .unwrap_or(false);
    let exe_in_default = default_dir
        .as_ref()
        .map(|d| d.join(APP_EXE).is_file())
        .unwrap_or(false);

    if version.is_none() && loc.is_none() && !exe_in_loc && !exe_in_default {
        return None;
    }
    let install_location = loc.filter(|d| d.join(APP_EXE).is_file()).or_else(|| {
        if exe_in_default {
            default_dir.clone()
        } else {
            None
        }
    });
    Some(InstallInfo {
        version,
        install_location,
        uninstall_string: uninstall,
    })
}

pub fn existing_install_dir() -> Option<PathBuf> {
    installed_info().and_then(|i| i.install_location)
}

/// Parse a version into numeric components (`0.4.0` -> `[0, 4, 0]`).
pub fn version_parts(v: &str) -> Vec<u64> {
    let trimmed = v.trim().trim_start_matches(['v', 'V']);
    trimmed
        .split(|c: char| !c.is_ascii_digit())
        .filter(|s| !s.is_empty())
        .map(|s| s.parse::<u64>().unwrap_or(0))
        .collect()
}

pub fn compare_versions(a: &str, b: &str) -> Ordering {
    let pa = version_parts(a);
    let pb = version_parts(b);
    let len = pa.len().max(pb.len());
    for i in 0..len {
        let x = pa.get(i).copied().unwrap_or(0);
        let y = pb.get(i).copied().unwrap_or(0);
        match x.cmp(&y) {
            Ordering::Equal => continue,
            other => return other,
        }
    }
    Ordering::Equal
}

/// CODE-36: Windows reports a running program as a sharing violation (32) or lock
/// violation (33), which Rust maps to `Uncategorized`/other kinds rather than
/// `PermissionDenied`. Some wrappers/redirectors still surface 5 (`PermissionDenied`).
pub fn is_file_in_use_error(err: &std::io::Error) -> bool {
    err.kind() == std::io::ErrorKind::PermissionDenied
        || matches!(err.raw_os_error(), Some(32) | Some(33) | Some(5))
}

/// True when `path` exists and cannot be opened for writing, which on Windows
/// usually means `slate.exe` is currently running.
pub fn is_file_in_use(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    if std::fs::metadata(path)
        .map(|m| m.permissions().readonly())
        .unwrap_or(false)
    {
        return false;
    }
    match std::fs::OpenOptions::new().write(true).open(path) {
        Ok(_) => false,
        Err(e) => is_file_in_use_error(&e),
    }
}

/// CODE-44: `Some(installed)` when `setup_version` is older than the installed Slate.
pub fn downgrade_from(installed: Option<&str>, setup_version: &str) -> Option<String> {
    let installed = installed?.trim();
    if installed.is_empty() {
        return None;
    }
    (compare_versions(installed, setup_version) == Ordering::Greater).then(|| installed.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ollama_version_json() {
        assert_eq!(
            parse_version_json(r#"{"version":"0.9.5"}"#),
            Some("0.9.5".to_string())
        );
        assert_eq!(
            parse_version_json("HTTP/1.1 200 OK\r\n\r\n{ \"version\" : \"1.2.3\" }"),
            Some("1.2.3".to_string())
        );
        assert_eq!(parse_version_json("{}"), None);
    }

    #[test]
    fn compares_versions_numerically() {
        assert_eq!(compare_versions("0.4.0", "0.4.0"), Ordering::Equal);
        assert_eq!(compare_versions("0.10.0", "0.9.9"), Ordering::Greater);
        assert_eq!(compare_versions("v0.4.1", "0.4.0"), Ordering::Greater);
        assert_eq!(compare_versions("1.0", "1.0.0"), Ordering::Equal);
        assert_eq!(compare_versions("0.3.0", "0.4.0"), Ordering::Less);
    }

    #[test]
    fn webview2_version_filter() {
        assert!(webview2_version_valid("159.0.0.1"));
        assert!(!webview2_version_valid("0.0.0.0"));
        assert!(!webview2_version_valid("  "));
    }

    #[test]
    fn downgrade_detection_compares_both_versions() {
        assert_eq!(
            downgrade_from(Some("0.5.0"), "0.4.1").as_deref(),
            Some("0.5.0")
        );
        assert_eq!(downgrade_from(Some("0.5.0"), "0.5.0"), None);
        assert_eq!(downgrade_from(Some("0.4.1"), "0.5.0"), None);
        assert_eq!(downgrade_from(None, "0.5.0"), None);
        assert_eq!(downgrade_from(Some(""), "0.5.0"), None);
    }

    #[test]
    fn sharing_violations_count_as_in_use() {
        use std::io::{Error, ErrorKind};
        assert!(is_file_in_use_error(&Error::from_raw_os_error(32)));
        assert!(is_file_in_use_error(&Error::from_raw_os_error(33)));
        assert!(is_file_in_use_error(&Error::from(
            ErrorKind::PermissionDenied
        )));
        assert!(!is_file_in_use_error(&Error::from(ErrorKind::NotFound)));
    }

    #[test]
    fn detection_runs_without_panicking() {
        let wv = detect_webview2();
        if let Some(v) = &wv.version {
            assert!(webview2_version_valid(v));
        }
        let _ = detect_ollama();
        let _ = installed_info();
    }
}
