//! Checked update check (SURV-5): asks GitHub for the newest release only when the user presses
//! "Check for updates". Nothing is downloaded or installed.

use std::time::Duration;

use serde_json::Value;

use crate::error::{AppError, redact_credentials};
use crate::models::UpdateInfo;
use crate::services::provider::read_body_limited;

const REPO: &str = "ibra-Tuna/Slate";
const LATEST_URL: &str = "https://api.github.com/repos/ibra-Tuna/Slate/releases/latest";
const MAX_RELEASE_BODY: usize = 512 * 1024;

/// Parses `"v0.5.1"` / `"0.6.0-rc1"` into `(major, minor, patch)`; `None` when not numeric.
pub fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    let core = v.trim().trim_start_matches(['v', 'V']);
    let core = core.split(['-', '+', ' ']).next()?;
    let mut parts = core.split('.').map(|p| p.parse::<u64>());
    let major = parts.next()?.ok()?;
    let minor = parts.next().unwrap_or(Ok(0)).ok()?;
    let patch = parts.next().unwrap_or(Ok(0)).ok()?;
    // Reject extra numeric components instead of silently comparing only the first three.
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

/// True when `latest` is a newer numeric version than `current`.
pub fn is_newer(current: &str, latest: &str) -> bool {
    match (parse_version(current), parse_version(latest)) {
        (Some(c), Some(l)) => l > c,
        _ => false,
    }
}

/// Parses the GitHub release JSON into [`UpdateInfo`].
pub fn parse_release(current_version: &str, body: &[u8]) -> Result<UpdateInfo, AppError> {
    let v: Value = serde_json::from_slice(body)
        .map_err(|e| AppError::Http(format!("unexpected GitHub response: {e}")))?;
    let tag = v
        .get("tag_name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::Http("GitHub release has no tag".into()))?;
    let latest_version = tag.trim_start_matches(['v', 'V']).to_string();
    let fallback = format!("https://github.com/{REPO}/releases/latest");
    let release_url = v
        .get("html_url")
        .and_then(Value::as_str)
        .and_then(|raw| url::Url::parse(raw).ok())
        .filter(|url| {
            url.scheme() == "https"
                && url.host_str() == Some("github.com")
                && url.port().is_none()
                && url.username().is_empty()
                && url.password().is_none()
                && url.query().is_none()
                && url.fragment().is_none()
                && url.path().starts_with(&format!("/{REPO}/releases/"))
        })
        .map(|url| url.to_string())
        .unwrap_or(fallback);
    let notes = v
        .get("body")
        .and_then(Value::as_str)
        .map(|s| s.chars().take(4000).collect::<String>())
        .filter(|s| !s.trim().is_empty());
    Ok(UpdateInfo {
        current_version: current_version.to_string(),
        update_available: is_newer(current_version, &latest_version),
        latest_version,
        release_url,
        published_at: v
            .get("published_at")
            .and_then(Value::as_str)
            .map(str::to_string),
        notes,
    })
}

/// Performs the checked GitHub latest-release request (15 s timeout, bounded body).
pub async fn check_for_update() -> Result<UpdateInfo, AppError> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("slate/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| AppError::Internal(format!("failed to build HTTP client: {e}")))?;
    let resp = client
        .get(LATEST_URL)
        .header("accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| {
            AppError::Http(format!(
                "could not reach GitHub: {}",
                redact_credentials(&e.without_url().to_string())
            ))
        })?;
    let status = resp.status();
    let bytes = read_body_limited(resp, MAX_RELEASE_BODY).await?;
    if !status.is_success() {
        return Err(AppError::Http(format!(
            "GitHub returned HTTP {}",
            status.as_u16()
        )));
    }
    parse_release(env!("CARGO_PKG_VERSION"), &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_comparison_handles_v_prefix_and_prerelease() {
        assert!(is_newer("0.5.1", "0.6.0"));
        assert!(is_newer("0.5.1", "v0.5.2"));
        assert!(is_newer("0.5.1", "1.0.0"));
        assert!(!is_newer("0.5.1", "0.5.1"));
        assert!(!is_newer("0.5.1", "0.5.0"));
        assert!(is_newer("0.5.1", "0.6.0-rc1"));
        assert!(!is_newer("0.5.1", "not-a-version"));
        assert_eq!(parse_version("1.2.3.4"), None);
        assert_eq!(parse_version("1.2.3."), None);
    }

    #[test]
    fn parses_a_latest_release_and_ignores_non_github_urls() {
        let body = br#"{"tag_name":"v9.9.9","html_url":"https://github.com/ibra-Tuna/Slate/releases/tag/v9.9.9","published_at":"2026-12-20T00:00:00Z","body":"notes"}"#;
        let info = parse_release("0.5.1", body).unwrap();
        assert_eq!(info.latest_version, "9.9.9");
        assert!(info.update_available);
        assert_eq!(info.current_version, "0.5.1");
        assert!(info.release_url.ends_with("/v9.9.9"));
        assert_eq!(info.notes.as_deref(), Some("notes"));

        let evil = br#"{"tag_name":"v9.9.9","html_url":"javascript:alert(1)"}"#;
        let info = parse_release("0.5.1", evil).unwrap();
        assert!(
            info.release_url
                .starts_with("https://github.com/ibra-Tuna/Slate/")
        );

        let off_repo = br#"{"tag_name":"v9.9.9","html_url":"https://github.com/another/repo/releases/tag/v9.9.9"}"#;
        let info = parse_release("0.5.1", off_repo).unwrap();
        assert_eq!(
            info.release_url,
            "https://github.com/ibra-Tuna/Slate/releases/latest"
        );
        let traversal = br#"{"tag_name":"v9.9.9","html_url":"https://github.com/ibra-Tuna/Slate/releases/%2e%2e/issues"}"#;
        let info = parse_release("0.5.1", traversal).unwrap();
        assert_eq!(
            info.release_url,
            "https://github.com/ibra-Tuna/Slate/releases/latest"
        );
        assert!(parse_release("0.5.1", br#"{}"#).is_err());
    }
}
