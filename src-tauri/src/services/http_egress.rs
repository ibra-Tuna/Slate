//! `HttpEgress` — the only way Slate's Rust code builds outbound HTTP (roadmap §1, C-27).
//!
//! Allowed destinations: the configured Ollama base URL, plus provider endpoints that
//! were explicitly enabled (Task 5.3). A non-loopback Ollama URL is refused unless the
//! user turned on `allowRemoteOllama`. Slate sends no telemetry.

use std::net::IpAddr;
use std::time::Duration;

use reqwest::Client;
use url::Url;

use crate::error::{AppError, redact_credentials};
use crate::models::AppSettings;

/// Connect timeout for every Ollama request. Per-request timeouts are set by callers
/// (metadata calls use `META_TIMEOUT`; streaming calls have none so long generations
/// are never cut off).
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
/// Total timeout for metadata calls (`/api/tags`, `/api/show`, `/api/ps`, version).
pub const META_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone)]
pub struct HttpEgress {
    ollama_base: Url,
    providers: Vec<Url>,
    client: Client,
}

impl HttpEgress {
    /// Validate `base_url` and build the shared client.
    ///
    /// Errors: `Config` for an unparsable / non-http(s) URL or one with a query/fragment;
    /// `PermissionDenied` for a non-loopback host without `allow_remote`.
    pub fn new(base_url: &str, allow_remote: bool) -> Result<Self, AppError> {
        let base = parse_base_url(base_url)?;
        if !is_loopback(&base) && !allow_remote {
            return Err(AppError::PermissionDenied(format!(
                "Ollama URL {} is not on this machine; enable \"Allow remote Ollama\" in Settings to use it",
                display_url(&base)
            )));
        }
        let builder = Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            // Never follow redirects: `client_for` authorizes the exact URL before sending,
            // and a redirect could otherwise reach a host that was never allowlisted.
            .redirect(reqwest::redirect::Policy::none())
            .user_agent(concat!("slate/", env!("CARGO_PKG_VERSION")));
        let mut builder = builder;
        if is_loopback(&base) {
            // Never route loopback traffic through a system/corporate proxy.
            builder = builder.no_proxy();
        }
        let client = builder
            .build()
            .map_err(|e| AppError::Internal(format!("failed to build HTTP client: {e}")))?;
        Ok(Self {
            ollama_base: base,
            providers: Vec::new(),
            client,
        })
    }

    pub fn from_settings(settings: &AppSettings) -> Result<Self, AppError> {
        Self::new(&settings.ollama_base_url, settings.allow_remote_ollama)
    }

    /// Whether the Ollama endpoint is loopback (local GPU probes describe the host).
    pub fn ollama_is_loopback(&self) -> bool {
        is_loopback(&self.ollama_base)
    }

    /// Allow an enabled provider endpoint (Task 5.3). Requests must stay under its path.
    ///
    /// Provider traffic must be encrypted unless it is loopback (a local OpenAI-compatible
    /// server), so an API key is never sent over plain HTTP to another machine.
    pub fn allow_provider(&mut self, endpoint: &str) -> Result<(), AppError> {
        let url = parse_base_url(endpoint)?;
        if url.scheme() != "https" && !is_loopback(&url) {
            return Err(AppError::PermissionDenied(format!(
                "provider {} must use https (plain http is only allowed on this machine)",
                display_url(&url)
            )));
        }
        self.providers.push(url);
        Ok(())
    }

    /// Resolve `path` under a provider base URL: `https://host/v1` + `chat/completions` is
    /// `https://host/v1/chat/completions` (the base keeps its trailing `/`).
    pub fn provider_url(&self, base: &str, path: &str) -> Result<Url, AppError> {
        let base = parse_base_url(base)?;
        base.join(path.trim_start_matches('/'))
            .map_err(|e| AppError::Config(format!("invalid provider path {path}: {e}")))
    }

    /// The Ollama base URL, always with a trailing `/`.
    pub fn ollama_base(&self) -> &Url {
        &self.ollama_base
    }

    pub fn is_remote(&self) -> bool {
        !is_loopback(&self.ollama_base)
    }

    /// Resolve an Ollama API path (e.g. `"api/tags"`) against the base URL.
    pub fn ollama_url(&self, path: &str) -> Result<Url, AppError> {
        self.ollama_base
            .join(path.trim_start_matches('/'))
            .map_err(|e| AppError::Config(format!("invalid Ollama path {path}: {e}")))
    }

    /// Returns the client iff `url` is under an allowed base (same scheme, host, port
    /// and path prefix). Everything else is `PermissionDenied`.
    pub fn client_for(&self, url: &Url) -> Result<&Client, AppError> {
        let allowed = std::iter::once(&self.ollama_base)
            .chain(self.providers.iter())
            .any(|base| is_under(base, url));
        if allowed {
            Ok(&self.client)
        } else {
            Err(AppError::PermissionDenied(format!(
                "outbound request to {} is not allowed (only the Ollama URL and enabled providers)",
                display_url(url)
            )))
        }
    }

    /// Convenience: `client_for(ollama_url(path))`.
    pub fn ollama(&self, path: &str) -> Result<(&Client, Url), AppError> {
        let url = self.ollama_url(path)?;
        let client = self.client_for(&url)?;
        Ok((client, url))
    }
}

fn parse_base_url(raw: &str) -> Result<Url, AppError> {
    let trimmed = raw.trim();
    let mut url = Url::parse(trimmed).map_err(|e| {
        AppError::Config(format!("invalid URL {}: {e}", redact_credentials(trimmed)))
    })?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err(AppError::Config(format!(
            "URL must be http or https: {}",
            display_url(&url)
        )));
    }
    if url.host().is_none() {
        return Err(AppError::Config(format!(
            "URL has no host: {}",
            display_url(&url)
        )));
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err(AppError::Config(format!(
            "URL must not contain a query or fragment: {}",
            display_url(&url)
        )));
    }
    if !url.path().ends_with('/') {
        let p = format!("{}/", url.path());
        url.set_path(&p);
    }
    Ok(url)
}

fn is_under(base: &Url, url: &Url) -> bool {
    base.scheme() == url.scheme()
        && base.host() == url.host()
        && base.port_or_known_default() == url.port_or_known_default()
        && url.username() == base.username()
        && url.path().starts_with(base.path())
}

/// `localhost`, `*.localhost`, 127.0.0.0/8, ::1 (and v4-mapped loopback).
pub fn is_loopback(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Domain(d)) => {
            let d = d.trim_end_matches('.').to_ascii_lowercase();
            d == "localhost" || d.ends_with(".localhost")
        }
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => {
            ip.is_loopback()
                || ip
                    .to_ipv4_mapped()
                    .map(|v4| IpAddr::V4(v4).is_loopback())
                    .unwrap_or(false)
        }
        None => false,
    }
}

/// URL for messages/logs: credentials stripped.
pub fn display_url(url: &Url) -> String {
    let mut u = url.clone();
    if !u.username().is_empty() || u.password().is_some() {
        let _ = u.set_username("***");
        let _ = u.set_password(None);
    }
    u.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_detection() {
        for ok in [
            "http://localhost:11434",
            "http://127.0.0.1:11434",
            "http://[::1]:11434",
            "http://127.3.2.1",
            "http://LOCALHOST.",
        ] {
            assert!(is_loopback(&Url::parse(ok).unwrap()), "{ok}");
        }
        for remote in [
            "http://10.0.0.5:11434",
            "http://example.com",
            "http://localhost.example.com",
            "http://0.0.0.0:11434",
        ] {
            assert!(!is_loopback(&Url::parse(remote).unwrap()), "{remote}");
        }
    }

    #[test]
    fn base_path_is_preserved() {
        let e = HttpEgress::new("https://box.local/ollama", true).unwrap();
        assert_eq!(
            e.ollama_url("api/tags").unwrap().as_str(),
            "https://box.local/ollama/api/tags"
        );
        assert!(
            e.client_for(&Url::parse("https://box.local/other/api/tags").unwrap())
                .is_err()
        );
    }

    #[test]
    fn rejects_bad_urls() {
        assert!(matches!(
            HttpEgress::new("ftp://localhost", false),
            Err(AppError::Config(_))
        ));
        assert!(matches!(
            HttpEgress::new("not a url", false),
            Err(AppError::Config(_))
        ));
        assert!(matches!(
            HttpEgress::new("http://localhost:11434/?x=1", false),
            Err(AppError::Config(_))
        ));
    }

    #[test]
    fn credentials_are_not_displayed() {
        let err = HttpEgress::new("http://bob:pw@10.1.1.1:11434", false).unwrap_err();
        assert!(!err.message().contains("pw"), "{err}");
    }

    #[test]
    fn providers_are_allowed_explicitly() {
        let mut e = HttpEgress::new("http://localhost:11434", false).unwrap();
        let p = Url::parse("https://api.example.com/v1/chat/completions").unwrap();
        assert!(e.client_for(&p).is_err());
        e.allow_provider("https://api.example.com/v1").unwrap();
        assert!(e.client_for(&p).is_ok());
        assert_eq!(
            e.provider_url("https://api.example.com/v1", "chat/completions")
                .unwrap()
                .as_str(),
            "https://api.example.com/v1/chat/completions"
        );
        // A sibling path of the enabled base stays denied.
        assert!(
            e.client_for(&Url::parse("https://api.example.com/v2/chat/completions").unwrap())
                .is_err()
        );
    }

    #[test]
    fn provider_urls_must_be_encrypted_or_loopback() {
        let mut e = HttpEgress::new("http://localhost:11434", false).unwrap();
        assert!(matches!(
            e.allow_provider("http://api.example.com/v1"),
            Err(AppError::PermissionDenied(_))
        ));
        e.allow_provider("http://127.0.0.1:1234/v1").unwrap();
        assert!(
            e.client_for(&Url::parse("http://127.0.0.1:1234/v1/chat/completions").unwrap())
                .is_ok()
        );
    }
}
