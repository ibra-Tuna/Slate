//! `AppError` (roadmap §3.2): every command returns `Result<T, AppError>`, serialized as
//! `{ "kind": "<Variant>", "message": "..." }`. `From` impls redact URLs that carry
//! credentials (C-41).

use serde::{Deserialize, Serialize};

use crate::models::AppErrorView;

#[derive(Debug, Clone, PartialEq, thiserror::Error, Serialize, Deserialize, specta::Type)]
#[serde(tag = "kind", content = "message")]
pub enum AppError {
    #[error("not a git repository: {0}")]
    NotAGitRepo(String),
    #[error("path escapes the workspace: {0}")]
    PathEscape(String),
    #[error("io error: {0}")]
    Io(String),
    #[error("http error: {0}")]
    Http(String),
    #[error("stream aborted: {0}")]
    StreamAborted(String),
    #[error("tool JSON repair failed: {0}")]
    JsonRepairFailed(String),
    #[error("tool loop detected: {0}")]
    ToolLoopDetected(String),
    #[error("step limit exceeded: {0}")]
    StepLimitExceeded(String),
    #[error("permission denied: {0}")]
    PermissionDenied(String),
    #[error("configuration error: {0}")]
    Config(String),
    #[error("Ollama unavailable: {0}")]
    OllamaUnavailable(String),
    #[error("model not found: {0}")]
    ModelNotFound(String),
    #[error("GPU budget exceeded: {0}")]
    GpuBudget(String),
    #[error("approval required: {0}")]
    ApprovalRequired(String),
    #[error("busy: {0}")]
    Busy(String),
    #[error("conflict: {0}")]
    Conflict(String),
    #[error("secret store error: {0}")]
    Secret(String),
    #[error("migration error: {0}")]
    Migration(String),
    #[error("internal error: {0}")]
    Internal(String),
}

impl AppError {
    pub fn kind(&self) -> &'static str {
        match self {
            AppError::NotAGitRepo(_) => "NotAGitRepo",
            AppError::PathEscape(_) => "PathEscape",
            AppError::Io(_) => "Io",
            AppError::Http(_) => "Http",
            AppError::StreamAborted(_) => "StreamAborted",
            AppError::JsonRepairFailed(_) => "JsonRepairFailed",
            AppError::ToolLoopDetected(_) => "ToolLoopDetected",
            AppError::StepLimitExceeded(_) => "StepLimitExceeded",
            AppError::PermissionDenied(_) => "PermissionDenied",
            AppError::Config(_) => "Config",
            AppError::OllamaUnavailable(_) => "OllamaUnavailable",
            AppError::ModelNotFound(_) => "ModelNotFound",
            AppError::GpuBudget(_) => "GpuBudget",
            AppError::ApprovalRequired(_) => "ApprovalRequired",
            AppError::Busy(_) => "Busy",
            AppError::Conflict(_) => "Conflict",
            AppError::Secret(_) => "Secret",
            AppError::Migration(_) => "Migration",
            AppError::Internal(_) => "Internal",
        }
    }

    pub fn message(&self) -> &str {
        match self {
            AppError::NotAGitRepo(m)
            | AppError::PathEscape(m)
            | AppError::Io(m)
            | AppError::Http(m)
            | AppError::StreamAborted(m)
            | AppError::JsonRepairFailed(m)
            | AppError::ToolLoopDetected(m)
            | AppError::StepLimitExceeded(m)
            | AppError::PermissionDenied(m)
            | AppError::Config(m)
            | AppError::OllamaUnavailable(m)
            | AppError::ModelNotFound(m)
            | AppError::GpuBudget(m)
            | AppError::ApprovalRequired(m)
            | AppError::Busy(m)
            | AppError::Conflict(m)
            | AppError::Secret(m)
            | AppError::Migration(m)
            | AppError::Internal(m) => m,
        }
    }

    pub fn view(&self) -> AppErrorView {
        AppErrorView {
            kind: self.kind().to_string(),
            message: self.message().to_string(),
        }
    }
}

impl From<AppError> for AppErrorView {
    fn from(e: AppError) -> Self {
        e.view()
    }
}

impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        AppError::Internal(format!("json: {e}"))
    }
}

impl From<tauri::Error> for AppError {
    fn from(e: tauri::Error) -> Self {
        AppError::Internal(redact_credentials(&e.to_string()))
    }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::Io(redact_credentials(&e.to_string()))
    }
}

/// reqwest errors embed the request URL. Connection-level failures map to
/// `OllamaUnavailable` (the only host reqwest talks to through `HttpEgress` is the
/// Ollama base URL or an enabled provider); everything else is `Http`. URLs carrying
/// credentials are redacted (C-41).
impl From<reqwest::Error> for AppError {
    fn from(e: reqwest::Error) -> Self {
        let msg = redact_credentials(&error_chain(&e));
        if e.is_connect() || e.is_timeout() {
            AppError::OllamaUnavailable(msg)
        } else {
            AppError::Http(msg)
        }
    }
}

fn error_chain(e: &dyn std::error::Error) -> String {
    let mut s = e.to_string();
    let mut src = e.source();
    while let Some(inner) = src {
        let part = inner.to_string();
        if !s.contains(&part) {
            s.push_str(": ");
            s.push_str(&part);
        }
        src = inner.source();
    }
    s
}

/// Replace `scheme://user:pass@host` userinfo with `scheme://***@host` anywhere in `s`.
pub fn redact_credentials(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(idx) = rest.find("://") {
        let (head, tail) = rest.split_at(idx + 3);
        out.push_str(head);
        // authority ends at the first '/', '?', '#', whitespace, or quote
        let end = tail
            .find(|c: char| {
                matches!(c, '/' | '?' | '#' | '"' | '\'' | ')' | '>') || c.is_whitespace()
            })
            .unwrap_or(tail.len());
        let authority = &tail[..end];
        if let Some(at) = authority.rfind('@') {
            out.push_str("***@");
            out.push_str(&authority[at + 1..]);
        } else {
            out.push_str(authority);
        }
        rest = &tail[end..];
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_as_kind_message() {
        let v = serde_json::to_value(AppError::ModelNotFound("x".into())).unwrap();
        assert_eq!(v, serde_json::json!({"kind":"ModelNotFound","message":"x"}));
        assert_eq!(
            AppError::ModelNotFound("x".into()).view().kind,
            "ModelNotFound"
        );
    }

    #[test]
    fn redacts_userinfo() {
        assert_eq!(
            redact_credentials(
                "error sending request for url (http://bob:s3cret@host:11434/api/tags)"
            ),
            "error sending request for url (http://***@host:11434/api/tags)"
        );
        assert_eq!(
            redact_credentials("http://localhost:11434/api"),
            "http://localhost:11434/api"
        );
        assert_eq!(redact_credentials("no url"), "no url");
    }
}
