//! Minimal synchronous HTTPS/HTTP downloader built on WinHTTP (no extra crates,
//! no external tools). Follows redirects and reports byte progress.

use std::fs::File;
use std::io::Write;
use std::path::Path;

use windows::Win32::Networking::WinHttp::{
    WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_FLAG_SECURE,
    WINHTTP_OPTION_REDIRECT_POLICY, WINHTTP_OPTION_REDIRECT_POLICY_DISALLOW_HTTPS_TO_HTTP,
    WINHTTP_QUERY_CONTENT_LENGTH, WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_STATUS_CODE,
    WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryDataAvailable,
    WinHttpQueryHeaders, WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest,
    WinHttpSetOption, WinHttpSetTimeouts,
};
use windows::core::PCWSTR;

use crate::win::wide;

struct Handle(*mut core::ffi::c_void);
impl Drop for Handle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                let _ = WinHttpCloseHandle(self.0);
            }
        }
    }
}

/// Deletes a partially written download unless it completed successfully.
struct PartialFile<'a> {
    path: &'a Path,
    keep: bool,
}
impl Drop for PartialFile<'_> {
    fn drop(&mut self) {
        if !self.keep {
            let _ = std::fs::remove_file(self.path);
        }
    }
}

struct Url {
    secure: bool,
    host: String,
    port: u16,
    path: String,
}

fn parse_url(url: &str) -> Result<Url, String> {
    let (scheme, rest) = if let Some(r) = url.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = url.strip_prefix("http://") {
        (false, r)
    } else {
        return Err(format!("Unsupported URL scheme: {url}"));
    };
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, "/"),
    };
    if authority.is_empty() {
        return Err(format!("URL has no host: {url}"));
    }
    let (host, port) = if let Some(rest) = authority.strip_prefix('[') {
        // IPv6 literal: [::1]:port
        let end = rest
            .find(']')
            .ok_or_else(|| format!("Invalid IPv6 URL: {url}"))?;
        let host = &rest[..end];
        let tail = &rest[end + 1..];
        let port = if let Some(p) = tail.strip_prefix(':') {
            p.parse::<u16>()
                .map_err(|_| format!("Invalid port in URL: {url}"))?
        } else if scheme {
            443
        } else {
            80
        };
        (host.to_string(), port)
    } else if let Some((h, p)) = authority.rsplit_once(':') {
        let port = p
            .parse::<u16>()
            .map_err(|_| format!("Invalid port in URL: {url}"))?;
        (h.to_string(), port)
    } else {
        (authority.to_string(), if scheme { 443 } else { 80 })
    };
    if host.is_empty() {
        return Err(format!("URL has no host: {url}"));
    }
    if path.contains(' ') || path.contains('\r') || path.contains('\n') {
        return Err(format!("URL path contains whitespace: {url}"));
    }
    Ok(Url {
        secure: scheme,
        host,
        port,
        path: path.to_string(),
    })
}

fn open_session(agent: &[u16]) -> Result<Handle, String> {
    unsafe {
        let auto = WinHttpOpen(
            PCWSTR(agent.as_ptr()),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            PCWSTR::null(),
            PCWSTR::null(),
            0,
        );
        if !auto.is_null() {
            return Ok(Handle(auto));
        }
        let fallback = WinHttpOpen(
            PCWSTR(agent.as_ptr()),
            WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
            PCWSTR::null(),
            PCWSTR::null(),
            0,
        );
        if fallback.is_null() {
            Err("WinHttpOpen failed".to_string())
        } else {
            Ok(Handle(fallback))
        }
    }
}

pub fn download_file(
    url: &str,
    dest: &Path,
    progress: &dyn Fn(u64, Option<u64>),
) -> Result<u64, String> {
    let parsed = parse_url(url)?;
    let agent = wide("SlateSetup/1.0 (Windows)");
    let session = open_session(&agent)?;

    unsafe {
        // Bound stalled servers so the installer UI cannot hang forever.
        let _ = WinHttpSetTimeouts(session.0, 10_000, 15_000, 30_000, 60_000);
        let host_w = wide(&parsed.host);
        let connect = Handle(WinHttpConnect(
            session.0,
            PCWSTR(host_w.as_ptr()),
            parsed.port,
            0,
        ));
        if connect.0.is_null() {
            return Err(format!("Could not connect to {}", parsed.host));
        }

        let verb = wide("GET");
        let path_w = wide(&parsed.path);
        let mut flags = windows::Win32::Networking::WinHttp::WINHTTP_OPEN_REQUEST_FLAGS(0);
        if parsed.secure {
            flags |= WINHTTP_FLAG_SECURE;
        }
        let request = Handle(WinHttpOpenRequest(
            connect.0,
            PCWSTR(verb.as_ptr()),
            PCWSTR(path_w.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            std::ptr::null(),
            flags,
        ));
        if request.0.is_null() {
            return Err("WinHttpOpenRequest failed".to_string());
        }

        // Follow redirects (fwlink and ollama.com both redirect to the real binary), but never
        // allow an HTTPS -> HTTP downgrade.
        let policy: u32 = WINHTTP_OPTION_REDIRECT_POLICY_DISALLOW_HTTPS_TO_HTTP;
        let _ = WinHttpSetOption(
            Some(request.0 as *const _),
            WINHTTP_OPTION_REDIRECT_POLICY,
            Some(&policy.to_ne_bytes()),
        );

        WinHttpSendRequest(request.0, None, None, 0, 0, 0)
            .map_err(|e| format!("Download request failed: {e}"))?;
        WinHttpReceiveResponse(request.0, std::ptr::null_mut())
            .map_err(|e| format!("Download response failed: {e}"))?;

        let mut status: u32 = 0;
        let mut status_len = std::mem::size_of::<u32>() as u32;
        let status_query = WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            PCWSTR::null(),
            Some(&mut status as *mut u32 as *mut core::ffi::c_void),
            &mut status_len,
            std::ptr::null_mut(),
        );
        if status_query.is_err() {
            return Err("Could not read HTTP status".to_string());
        }
        if !(200..300).contains(&status) {
            return Err(format!("Server returned HTTP {status}"));
        }

        let mut content_length: u32 = 0;
        let mut cl_len = std::mem::size_of::<u32>() as u32;
        let total = if WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_CONTENT_LENGTH | WINHTTP_QUERY_FLAG_NUMBER,
            PCWSTR::null(),
            Some(&mut content_length as *mut u32 as *mut core::ffi::c_void),
            &mut cl_len,
            std::ptr::null_mut(),
        )
        .is_ok()
            && content_length > 0
        {
            Some(content_length as u64)
        } else {
            None
        };

        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Could not create download folder: {e}"))?;
        }
        // Do not remove a pre-existing destination if the request fails before opening it.
        let mut guard = PartialFile {
            path: dest,
            keep: true,
        };
        let mut file =
            File::create(dest).map_err(|e| format!("Could not create {}: {e}", dest.display()))?;
        guard.keep = false;

        let mut buf = vec![0u8; 64 * 1024];
        let mut done: u64 = 0;
        loop {
            let mut available: u32 = 0;
            WinHttpQueryDataAvailable(request.0, &mut available)
                .map_err(|e| format!("Download read failed: {e}"))?;
            if available == 0 {
                break;
            }
            let mut remaining = available;
            while remaining > 0 {
                let want = remaining.min(buf.len() as u32);
                let mut read: u32 = 0;
                WinHttpReadData(
                    request.0,
                    buf.as_mut_ptr() as *mut core::ffi::c_void,
                    want,
                    &mut read,
                )
                .map_err(|e| format!("Download read failed: {e}"))?;
                if read == 0 {
                    break;
                }
                file.write_all(&buf[..read as usize])
                    .map_err(|e| format!("Could not write download: {e}"))?;
                done += read as u64;
                progress(done, total);
                remaining = remaining.saturating_sub(read);
            }
        }
        file.flush()
            .map_err(|e| format!("Could not flush download: {e}"))?;
        if done == 0 {
            return Err("Download was empty".to_string());
        }
        if let Some(expected) = total
            && done != expected
        {
            return Err(format!(
                "Download was incomplete ({done} of {expected} bytes)"
            ));
        }
        guard.keep = true;
        Ok(done)
    }
}

pub fn human_bytes(n: u64) -> String {
    if n >= 1024 * 1024 {
        format!("{:.1} MB", n as f64 / (1024.0 * 1024.0))
    } else if n >= 1024 {
        format!("{:.0} KB", n as f64 / 1024.0)
    } else {
        format!("{n} B")
    }
}

pub fn download_progress_text(done: u64, total: Option<u64>) -> String {
    match total {
        Some(t) if t > 0 => {
            let pct = ((done as f64 / t as f64) * 100.0).min(100.0) as u32;
            format!(
                "Downloading… {pct}% ({}/{})",
                human_bytes(done),
                human_bytes(t)
            )
        }
        _ => format!("Downloading… {}", human_bytes(done)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_https_urls() {
        let u = parse_url("https://ollama.com/download/OllamaSetup.exe").unwrap();
        assert!(u.secure);
        assert_eq!(u.host, "ollama.com");
        assert_eq!(u.port, 443);
        assert_eq!(u.path, "/download/OllamaSetup.exe");

        let u = parse_url("http://127.0.0.1:8080/test.bin").unwrap();
        assert!(!u.secure);
        assert_eq!(u.host, "127.0.0.1");
        assert_eq!(u.port, 8080);
        assert_eq!(u.path, "/test.bin");
    }

    #[test]
    fn rejects_bad_urls() {
        assert!(parse_url("ftp://example.com/x").is_err());
        assert!(parse_url("https://").is_err());
        assert!(parse_url("https://example.com/a b").is_err());
    }

    #[test]
    fn formats_progress() {
        assert_eq!(
            download_progress_text(50, Some(100)),
            "Downloading… 50% (50 B/100 B)"
        );
        assert_eq!(human_bytes(1024 * 1024), "1.0 MB");
    }
}
