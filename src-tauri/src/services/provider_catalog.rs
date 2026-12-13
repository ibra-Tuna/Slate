//! Provider model discovery (v0.2.0 "bring your own key").
//!
//! `GET {base}/models` returns the provider's model ids. The key never leaves Rust: the
//! command reads it from `Secrets`, allows the endpoint on the shared egress for this call
//! only, and returns ids to the window. Both OpenAI-compatible and Anthropic use the same
//! `{ "data": [ { "id": "..." } ] }` envelope.

use std::time::Duration;

use serde_json::Value;

use crate::error::AppError;
use crate::models::ProviderKind;
use crate::services::http_egress::HttpEgress;
use crate::state::AppState;

/// Hard caps so a hostile or broken provider cannot freeze the UI.
pub const MAX_MODELS: usize = 500;
pub const MAX_MODEL_ID: usize = 200;
/// Response body cap for `/models` (lists are small; anything larger is rejected).
pub const MAX_BODY: usize = 1024 * 1024;
pub const MODELS_TIMEOUT: Duration = Duration::from_secs(15);
pub const MODELS_PATH: &str = "models";

/// Parse a model list. `kind` is kept so the Anthropic envelope can grow fields without
/// changing callers; today both adapters share the same `{data:[{id}]}` shape.
pub fn parse_models(kind: ProviderKind, body: &[u8]) -> Result<Vec<String>, AppError> {
    let _ = kind;
    let value: Value = serde_json::from_slice(body)
        .map_err(|e| AppError::Config(format!("the provider returned no model list ({e})")))?;
    let data = value
        .get("data")
        .and_then(Value::as_array)
        .ok_or_else(|| AppError::Config("the provider returned no model list".into()))?;

    let mut ids: Vec<String> = data
        .iter()
        .filter_map(|entry| entry.get("id").and_then(Value::as_str))
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(truncate_id)
        .collect();
    ids.sort();
    ids.dedup();
    ids.truncate(MAX_MODELS);
    Ok(ids)
}

fn truncate_id(id: &str) -> String {
    if id.len() <= MAX_MODEL_ID {
        return id.to_string();
    }
    let mut end = MAX_MODEL_ID;
    while !id.is_char_boundary(end) {
        end -= 1;
    }
    id[..end].to_string()
}

/// Fetch the provider's model ids with `key`. The caller supplies an egress that has
/// already allowed (or is about to allow) `base_url`; this function allows it itself so a
/// call cannot borrow an unrelated provider grant.
pub async fn fetch_models(
    egress: &HttpEgress,
    kind: ProviderKind,
    base_url: &str,
    key: &str,
) -> Result<Vec<String>, AppError> {
    let mut allowed = egress.clone();
    allowed.allow_provider(base_url)?;
    let url = allowed.provider_url(base_url, MODELS_PATH)?;
    let client = allowed.client_for(&url)?;

    let mut req = client.get(url).timeout(MODELS_TIMEOUT);
    req = match kind {
        ProviderKind::Openai => req.header("authorization", format!("Bearer {key}")),
        ProviderKind::Anthropic => req
            .header("x-api-key", key)
            .header("anthropic-version", "2023-06-01"),
    };

    let resp = req.send().await.map_err(|e| {
        AppError::Http(format!("could not reach the provider: {}", e.without_url()))
    })?;
    if resp
        .content_length()
        .is_some_and(|len| len > MAX_BODY as u64)
    {
        return Err(AppError::Http(
            "the provider's model list is too large".into(),
        ));
    }
    let status = resp.status();
    let bytes = resp.bytes().await.map_err(|e| {
        AppError::Http(format!(
            "could not read the provider reply: {}",
            e.without_url()
        ))
    })?;
    if bytes.len() > MAX_BODY {
        return Err(AppError::Http(
            "the provider's model list is too large".into(),
        ));
    }
    if !status.is_success() {
        let body = String::from_utf8_lossy(&bytes);
        return Err(http_error(status, &body));
    }
    parse_models(kind, &bytes)
}

/// Read the key from the OS keychain and list the provider's models. Missing key fails
/// before any network call.
pub async fn models_for(
    state: &AppState,
    provider: &str,
    kind: ProviderKind,
    base_url: &str,
) -> Result<Vec<String>, AppError> {
    let secrets = state.secrets.clone();
    let id = provider.to_string();
    let key = tokio::task::spawn_blocking(move || secrets.get(&id))
        .await
        .map_err(|e| AppError::Internal(format!("secret lookup failed: {e}")))??;
    let egress = (*state.ollama.egress()).clone();
    fetch_models(&egress, kind, base_url, &key).await
}

fn http_error(status: reqwest::StatusCode, body: &str) -> AppError {
    let detail = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v.get("error").map(crate::services::provider::error_message))
        .unwrap_or_else(|| body.trim().chars().take(300).collect());
    match status.as_u16() {
        401 | 403 => AppError::Secret("the provider rejected this API key".into()),
        404 => AppError::Config("this endpoint has no model list; type model ids instead".into()),
        429 => AppError::Http("the provider is rate limiting requests; try again shortly".into()),
        code if detail.is_empty() => AppError::Http(format!("the provider returned HTTP {code}")),
        code => AppError::Http(format!("HTTP {code}: {detail}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_openai_envelope_sorted_and_deduped() {
        let body = br#"{"data":[{"id":"zeta"},{"id":"alpha"},{"id":"zeta"}]}"#;
        assert_eq!(
            parse_models(ProviderKind::Openai, body).unwrap(),
            ["alpha", "zeta"]
        );
    }

    #[test]
    fn reads_the_same_envelope_for_anthropic() {
        let body = br#"{"data":[{"id":"claude-sonnet-4-5"},{"id":"claude-haiku-4-5"}]}"#;
        assert_eq!(
            parse_models(ProviderKind::Anthropic, body).unwrap().len(),
            2
        );
    }

    #[test]
    fn rejects_a_body_that_is_not_a_model_list() {
        for body in [
            &b"not json"[..],
            br#"{"error":{"message":"nope"}}"#,
            br#"{"data":"x"}"#,
        ] {
            assert!(
                parse_models(ProviderKind::Openai, body).is_err(),
                "{:?}",
                body
            );
        }
    }

    #[test]
    fn skips_non_string_ids_and_caps_the_result() {
        let mut ids = String::new();
        for i in 0..(MAX_MODELS + 20) {
            if i > 0 {
                ids.push(',');
            }
            ids.push_str(&format!("{{\"id\":\"m{i:04}\"}}"));
        }
        let body = format!("{{\"data\":[{ids},{{\"id\":7}},{{}},{{\"id\":\"\"}}]}}");
        let got = parse_models(ProviderKind::Openai, body.as_bytes()).unwrap();
        assert_eq!(got.len(), MAX_MODELS);
        assert!(
            got.iter()
                .all(|id| !id.is_empty() && id.len() <= MAX_MODEL_ID)
        );
    }
}
