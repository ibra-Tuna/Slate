//! v0.2.0: provider model discovery against a loopback mock (no real key, no network).
mod common;

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use axum::routing::get;
use common::*;
use slate_lib::error::AppError;
use slate_lib::models::{AppSettings, ProviderKind};
use slate_lib::services::provider_catalog::models_for;
use slate_lib::services::secrets::{MemoryStore, Secrets};
use slate_lib::state::AppState;

#[derive(Clone)]
struct Cfg {
    status: StatusCode,
    body: String,
    auth: Arc<Mutex<Option<String>>>,
    hits: Arc<AtomicUsize>,
}

impl Cfg {
    fn ok(body: &str) -> Self {
        Self::status(StatusCode::OK, body)
    }

    fn status(status: StatusCode, body: &str) -> Self {
        Self {
            status,
            body: body.to_string(),
            auth: Arc::default(),
            hits: Arc::default(),
        }
    }

    fn hits(&self) -> usize {
        self.hits.load(Ordering::SeqCst)
    }
}

async fn catalog_route(State(cfg): State<Cfg>, headers: HeaderMap) -> Response {
    cfg.hits.fetch_add(1, Ordering::SeqCst);
    *cfg.auth.lock().unwrap() = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    Response::builder()
        .status(cfg.status)
        .body(Body::from(cfg.body.clone()))
        .unwrap()
}

fn state(key: Option<&str>) -> AppState {
    state_bound(key, "https://unused.invalid")
}

fn state_bound(key: Option<&str>, base_url: &str) -> AppState {
    let state = AppState::with_settings(&AppSettings::default())
        .with_secrets(Secrets::with_store(Arc::new(MemoryStore::default())));
    if let Some(key) = key {
        state
            .secrets
            .set_for_host("cp-test", key, base_url)
            .unwrap();
    }
    state
}

fn router(cfg: Cfg) -> Router {
    Router::new()
        .route("/v1/models", get(catalog_route))
        .with_state(cfg)
}

#[tokio::test]
async fn lists_models_and_sends_the_key_as_a_bearer_header() {
    let cfg = Cfg::ok(r#"{"data":[{"id":"b"},{"id":"a"}]}"#);
    let srv = mock_ollama(router(cfg.clone())).await;
    let got = models_for(
        &state_bound(Some("sk-test"), &format!("{}/v1", srv.base_url)),
        "cp-test",
        ProviderKind::Openai,
        &format!("{}/v1", srv.base_url),
    )
    .await
    .unwrap();
    assert_eq!(got, ["a", "b"]);
    assert_eq!(cfg.auth.lock().unwrap().as_deref(), Some("Bearer sk-test"));
}

#[tokio::test]
async fn a_rejected_key_is_a_secret_error() {
    let cfg = Cfg::status(
        StatusCode::UNAUTHORIZED,
        r#"{"error":{"message":"bad key"}}"#,
    );
    let srv = mock_ollama(router(cfg)).await;
    let err = models_for(
        &state_bound(Some("sk-wrong"), &format!("{}/v1", srv.base_url)),
        "cp-test",
        ProviderKind::Openai,
        &format!("{}/v1", srv.base_url),
    )
    .await
    .unwrap_err();
    assert!(
        matches!(&err, AppError::Secret(message) if message.contains("rejected")),
        "{err:?}"
    );
}

#[tokio::test]
async fn a_missing_key_fails_before_any_request() {
    let cfg = Cfg::ok(r#"{"data":[]}"#);
    let srv = mock_ollama(router(cfg.clone())).await;
    // Non-loopback provider: a key is required and the failure happens before any request.
    let err = models_for(
        &state(None),
        "cp-test",
        ProviderKind::Openai,
        "https://example.invalid/v1",
    )
    .await
    .unwrap_err();
    assert!(
        matches!(&err, AppError::Secret(message) if message.contains("no API key")),
        "{err:?}"
    );
    assert_eq!(cfg.hits(), 0, "no request may leave without a key");
    // A loopback endpoint without a key is allowed (CODE-88) and reaches the mock.
    let cfg_ok = Cfg::ok(r#"{"data":[{"id":"m"}]}"#);
    let srv_ok = mock_ollama(router(cfg_ok.clone())).await;
    let got = models_for(
        &state(None),
        "cp-test",
        ProviderKind::Openai,
        &format!("{}/v1", srv_ok.base_url),
    )
    .await
    .unwrap();
    assert_eq!(got, ["m"]);
    drop(srv);
}

#[tokio::test]
async fn an_endpoint_without_a_model_list_is_a_config_error() {
    let cfg = Cfg::status(StatusCode::NOT_FOUND, r#"{"error":{"message":"nope"}}"#);
    let srv = mock_ollama(router(cfg)).await;
    let err = models_for(
        &state_bound(Some("sk-test"), &format!("{}/v1", srv.base_url)),
        "cp-test",
        ProviderKind::Openai,
        &format!("{}/v1", srv.base_url),
    )
    .await
    .unwrap_err();
    assert!(
        matches!(&err, AppError::Config(message) if message.contains("type model ids")),
        "{err:?}"
    );
}

#[tokio::test]
async fn an_oversized_body_is_rejected_without_panicking() {
    let cfg = Cfg::ok(&"x".repeat(2 * 1024 * 1024));
    let srv = mock_ollama(router(cfg)).await;
    let err = models_for(
        &state_bound(Some("sk-test"), &format!("{}/v1", srv.base_url)),
        "cp-test",
        ProviderKind::Openai,
        &format!("{}/v1", srv.base_url),
    )
    .await
    .unwrap_err();
    assert!(
        matches!(&err, AppError::Http(message) if message.contains("too large")),
        "{err:?}"
    );
}

#[tokio::test]
async fn remote_plain_http_is_denied_before_any_request() {
    let cfg = Cfg::ok(r#"{"data":[]}"#);
    let srv = mock_ollama(router(cfg.clone())).await;
    let err = models_for(
        &state_bound(Some("sk-test"), "http://example.com/v1"),
        "cp-test",
        ProviderKind::Openai,
        "http://example.com/v1",
    )
    .await
    .unwrap_err();
    assert!(matches!(err, AppError::PermissionDenied(_)), "{err:?}");
    assert_eq!(cfg.hits(), 0);
    drop(srv);
}
