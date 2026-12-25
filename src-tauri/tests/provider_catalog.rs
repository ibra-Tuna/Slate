//! Session 5: normalized provider/model catalog + settings reconfigure coherence.
mod common;

use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use common::*;
use serde_json::{Value, json};
use slate_lib::commands::workspace::apply_settings;
use slate_lib::error::AppError;
use slate_lib::models::{
    AppSettings, CatalogAuthKind, CatalogProviderKind, CloudProviderInput, ProviderKind,
};
use slate_lib::services::persistence::Persistence;
use slate_lib::services::provider_catalog::catalog_for;
use slate_lib::services::secrets::{MemoryStore, Secrets};
use slate_lib::services::workspace::WorkspaceStore;
use slate_lib::state::AppState;

#[derive(Clone)]
struct OllamaMock {
    tags: Arc<Mutex<Value>>,
    show_calls: Arc<Mutex<Vec<String>>>,
}

async fn tags(State(s): State<OllamaMock>) -> Json<Value> {
    Json(s.tags.lock().unwrap().clone())
}

async fn show(State(s): State<OllamaMock>, Json(body): Json<Value>) -> Response {
    let model = body["model"].as_str().unwrap_or("").to_string();
    s.show_calls.lock().unwrap().push(model.clone());
    match model.as_str() {
        "chat:latest" => Json(json!({
            "capabilities": ["completion", "thinking", "tools", "vision"],
            "thinking": { "values": [false, true], "default": true },
            "details": { "parameter_size": "4B", "quantization_level": "Q4" },
            "model_info": { "general.architecture": "qwen35", "qwen35.context_length": 131072 }
        }))
        .into_response(),
        "embed:latest" => Json(json!({
            "capabilities": ["embeddings"],
            "model_info": { "bert.context_length": 512 }
        }))
        .into_response(),
        other => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": format!("model '{other}' not found") })),
        )
            .into_response(),
    }
}

async fn ps() -> Json<Value> {
    Json(json!({
        "models": [{
            "name": "chat:latest", "model": "chat:latest",
            "size": 1000, "size_vram": 800,
            "context_length": 8192,
            "expires_at": "2026-12-23T12:00:00Z"
        }]
    }))
}

fn ollama_router(mock: OllamaMock) -> Router {
    Router::new()
        .route("/api/tags", get(tags))
        .route("/api/show", post(show))
        .route("/api/ps", get(ps))
        .with_state(mock)
}

fn state_with_base(base_url: &str) -> AppState {
    let settings = AppSettings {
        ollama_base_url: base_url.to_string(),
        ..AppSettings::default()
    };
    AppState::with_settings(&settings)
        .with_secrets(Secrets::with_store(Arc::new(MemoryStore::default())))
}

fn tags_fixture(chat_digest: &str) -> Value {
    json!({
        "models": [
            {
                "name": "chat:latest", "model": "chat:latest", "digest": chat_digest,
                "modified_at": "2026-12-23T00:00:00Z", "size": 1000,
                "details": { "family": "qwen35", "parameter_size": "4B" }
            },
            {
                "name": "embed:latest", "model": "embed:latest", "digest": "e1",
                "modified_at": "2026-12-23T00:00:00Z", "size": 500,
                "details": { "family": "bert" }
            }
        ]
    })
}

#[tokio::test]
async fn local_discovery_is_digest_aware_and_maps_capabilities_and_residency() {
    let mock = OllamaMock {
        tags: Arc::new(Mutex::new(tags_fixture("d1"))),
        show_calls: Arc::default(),
    };
    let srv = mock_ollama(ollama_router(mock.clone())).await;
    let state = state_with_base(&srv.base_url);
    let catalog = catalog_for(&state, &[]).await.unwrap();

    let local = &catalog.providers[0];
    assert_eq!(local.id, "ollama");
    assert_eq!(local.kind, CatalogProviderKind::Ollama);
    assert_eq!(local.auth, CatalogAuthKind::None);
    assert!(local.local && !local.remote);
    assert!(local.enabled);
    assert!(local.error.is_none());

    let chat = local
        .models
        .iter()
        .find(|m| m.id == "chat:latest")
        .expect("chat model");
    assert_eq!(chat.context_max, Some(131_072));
    assert_eq!(chat.max_input_tokens, Some(131_072));
    assert!(chat.capabilities.completion);
    assert!(chat.capabilities.tools && chat.capabilities.vision && chat.capabilities.thinking);
    assert_eq!(chat.thinking_values, vec![json!(false), json!(true)]);
    assert_eq!(chat.thinking_default, Some(json!(true)));
    let residency = chat.residency.as_ref().expect("loaded chat residency");
    assert!(residency.loaded && !residency.fully_on_gpu && !residency.fits_vram);
    assert_eq!(residency.offload_bytes, 200);
    assert_eq!(residency.context_length, Some(8192));

    let embed = local
        .models
        .iter()
        .find(|m| m.id == "embed:latest")
        .expect("embed model");
    assert!(!embed.capabilities.completion);
    assert!(embed.capabilities.embeddings);
    assert_eq!(embed.context_max, Some(512));

    // Same digest: cache serves both `/api/show` results.
    assert_eq!(mock.show_calls.lock().unwrap().len(), 2);
    let _ = catalog_for(&state, &[]).await.unwrap();
    assert_eq!(
        mock.show_calls.lock().unwrap().len(),
        2,
        "unchanged digests must not refetch /api/show"
    );

    // A changed digest refetches only that model.
    *mock.tags.lock().unwrap() = tags_fixture("d2");
    let _ = catalog_for(&state, &[]).await.unwrap();
    let calls = mock.show_calls.lock().unwrap().clone();
    assert_eq!(
        calls.len(),
        3,
        "changed digest refetches one model: {calls:?}"
    );
    assert_eq!(calls.last().map(String::as_str), Some("chat:latest"));

    assert!(
        catalog
            .diagnostics
            .iter()
            .any(|d| d.code == "ollama.endpoint")
    );
}

#[tokio::test]
async fn cloud_catalog_parses_limits_capabilities_and_auth_separately_from_local() {
    #[derive(Clone, Default)]
    struct SeenAuth(Arc<Mutex<Option<String>>>);
    async fn models_route(State(seen): State<SeenAuth>, headers: HeaderMap) -> Json<Value> {
        *seen.0.lock().unwrap() = headers
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        Json(json!({
            "data": [
                {
                    "id": "m1",
                    "display_name": "Model One",
                    "context_length": 65536,
                    "max_output_tokens": 4096,
                    "architecture": { "input_modalities": ["text", "image"] },
                    "supported_parameters": ["tools", "reasoning_effort"],
                    "reasoning": { "supported_efforts": ["low", "high"], "default_effort": "high" }
                },
                {
                    "id": "embed-1",
                    "type": "embedding",
                    "model_info": { "max_input_tokens": 8192 }
                },
                { "id": "tts-1" }
            ]
        }))
    }
    let seen = SeenAuth::default();
    let cloud = mock_ollama(
        Router::new()
            .route("/v1/models", get(models_route))
            .with_state(seen.clone()),
    )
    .await;

    let mock = OllamaMock {
        tags: Arc::new(Mutex::new(tags_fixture("d1"))),
        show_calls: Arc::default(),
    };
    let osrv = mock_ollama(ollama_router(mock)).await;
    let state = state_with_base(&osrv.base_url);
    state
        .secrets
        .set_for_host(
            "cp-cloud",
            "sk-test-1234",
            &format!("{}/v1", cloud.base_url),
        )
        .unwrap();

    let input = CloudProviderInput {
        id: "cp-cloud".into(),
        name: "Cloud One".into(),
        kind: ProviderKind::Openai,
        base_url: format!("{}/v1", cloud.base_url),
        models: vec!["manual-model".into()],
        discover: Some(true),
    };
    let catalog = catalog_for(&state, &[input]).await.unwrap();
    let provider = catalog
        .providers
        .iter()
        .find(|p| p.id == "cp-cloud")
        .expect("cloud provider");
    assert_eq!(provider.kind, CatalogProviderKind::Openai);
    assert_eq!(provider.auth, CatalogAuthKind::Bearer);
    assert!(provider.local && !provider.remote);
    assert!(provider.has_key && provider.enabled);
    assert!(provider.error.is_none());
    assert_eq!(
        seen.0.lock().unwrap().as_deref(),
        Some("Bearer sk-test-1234")
    );

    let m1 = provider
        .models
        .iter()
        .find(|m| m.provider_model_id == "m1")
        .unwrap();
    assert_eq!(m1.id, "cloud:cp-cloud:m1");
    assert_eq!(m1.display_name, "Model One");
    assert_eq!(m1.context_max, Some(65_536));
    assert_eq!(m1.max_input_tokens, Some(65_536));
    assert_eq!(m1.max_output_tokens, Some(4096));
    assert!(m1.capabilities.completion && m1.capabilities.tools && m1.capabilities.vision);
    assert!(m1.capabilities.thinking);
    assert_eq!(m1.thinking_values, vec![json!("low"), json!("high")]);
    assert_eq!(m1.thinking_default, Some(json!("high")));

    let embed = provider
        .models
        .iter()
        .find(|m| m.provider_model_id == "embed-1")
        .unwrap();
    assert!(!embed.capabilities.completion && embed.capabilities.embeddings);

    assert!(
        provider
            .models
            .iter()
            .any(|m| m.provider_model_id == "manual-model"),
        "configured manual models stay in the catalog"
    );
    assert!(
        !provider
            .models
            .iter()
            .any(|m| m.provider_model_id == "tts-1"),
        "media-only model types are filtered out"
    );
}

#[tokio::test]
async fn known_provider_metadata_fills_limits_without_network_and_remote_is_flagged() {
    let mock = OllamaMock {
        tags: Arc::new(Mutex::new(tags_fixture("d1"))),
        show_calls: Arc::default(),
    };
    let osrv = mock_ollama(ollama_router(mock)).await;
    let state = state_with_base(&osrv.base_url);

    let input = CloudProviderInput {
        id: "cp-groq".into(),
        name: "Groq".into(),
        kind: ProviderKind::Openai,
        base_url: "https://api.groq.com/openai/v1/".into(),
        models: vec![
            "openai/gpt-oss-safeguard-20b".into(),
            "openai/gpt-oss-20b".into(),
        ],
        discover: Some(false),
    };
    let catalog = catalog_for(&state, &[input]).await.unwrap();
    let provider = catalog
        .providers
        .iter()
        .find(|p| p.id == "cp-groq")
        .unwrap();
    assert!(provider.remote && !provider.local);
    assert_eq!(provider.base_url, "https://api.groq.com/openai/v1");
    assert!(!provider.has_key && !provider.enabled);
    assert!(provider.error.is_none());

    let guarded = provider
        .models
        .iter()
        .find(|m| m.provider_model_id == "openai/gpt-oss-safeguard-20b")
        .unwrap();
    assert_eq!(guarded.context_max, Some(131_072));
    assert_eq!(guarded.max_output_tokens, Some(32_768));
    assert!(guarded.capabilities.tools && guarded.capabilities.thinking);

    let custom = CloudProviderInput {
        id: "cp-custom".into(),
        name: "Custom".into(),
        kind: ProviderKind::Openai,
        base_url: "http://localhost:8000/v1".into(),
        models: vec!["my-model".into()],
        discover: Some(false),
    };
    let catalog = catalog_for(&state, &[custom]).await.unwrap();
    let provider = catalog
        .providers
        .iter()
        .find(|p| p.id == "cp-custom")
        .unwrap();
    assert!(provider.local && !provider.remote);
    assert_eq!(provider.models[0].context_max, None);
    assert_eq!(provider.auth, CatalogAuthKind::Bearer);
}

#[tokio::test]
async fn cloud_discovery_failure_is_reported_without_dropping_configured_models() {
    let cloud = mock_ollama(Router::new().route(
        "/v1/models",
        get(|| async {
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": { "message": "invalid api key" } })),
            )
        }),
    ))
    .await;
    let mock = OllamaMock {
        tags: Arc::new(Mutex::new(tags_fixture("d1"))),
        show_calls: Arc::default(),
    };
    let osrv = mock_ollama(ollama_router(mock)).await;
    let state = state_with_base(&osrv.base_url);
    state
        .secrets
        .set_for_host("cp-bad", "sk-wrong", &format!("{}/v1", cloud.base_url))
        .unwrap();

    let input = CloudProviderInput {
        id: "cp-bad".into(),
        name: "Bad".into(),
        kind: ProviderKind::Anthropic,
        base_url: format!("{}/v1", cloud.base_url),
        models: vec!["kept-model".into()],
        discover: Some(true),
    };
    let catalog = catalog_for(&state, &[input]).await.unwrap();
    let provider = catalog.providers.iter().find(|p| p.id == "cp-bad").unwrap();
    assert_eq!(provider.auth, CatalogAuthKind::XApiKey);
    assert!(
        provider
            .error
            .as_deref()
            .is_some_and(|e| e.contains("rejected")),
        "unexpected error: {:?}",
        provider.error
    );
    assert!(
        provider
            .models
            .iter()
            .any(|m| m.provider_model_id == "kept-model"),
        "configured models stay available when discovery fails"
    );
    assert!(
        catalog
            .diagnostics
            .iter()
            .any(|d| d.code == "provider.discovery" && d.message.contains("Bad"))
    );
}

#[tokio::test]
async fn anthropic_discovery_sends_x_api_key_and_parses_display_names() {
    #[derive(Clone, Default)]
    struct Headers(Arc<Mutex<(Option<String>, Option<String>)>>);
    async fn route(State(seen): State<Headers>, headers: HeaderMap) -> Json<Value> {
        *seen.0.lock().unwrap() = (
            headers
                .get("x-api-key")
                .and_then(|v| v.to_str().ok())
                .map(str::to_string),
            headers
                .get("anthropic-version")
                .and_then(|v| v.to_str().ok())
                .map(str::to_string),
        );
        Json(json!({
            "data": [{ "id": "claude-sonnet-4-5", "display_name": "Claude Sonnet 4.5", "type": "model" }]
        }))
    }
    let seen = Headers::default();
    let cloud = mock_ollama(
        Router::new()
            .route("/v1/models", get(route))
            .with_state(seen.clone()),
    )
    .await;
    let mock = OllamaMock {
        tags: Arc::new(Mutex::new(tags_fixture("d1"))),
        show_calls: Arc::default(),
    };
    let osrv = mock_ollama(ollama_router(mock)).await;
    let state = state_with_base(&osrv.base_url);
    state
        .secrets
        .set_for_host("cp-ant", "sk-ant-test", &format!("{}/v1", cloud.base_url))
        .unwrap();

    let input = CloudProviderInput {
        id: "cp-ant".into(),
        name: "Anthropic".into(),
        kind: ProviderKind::Anthropic,
        base_url: format!("{}/v1", cloud.base_url),
        models: vec![],
        discover: Some(true),
    };
    let catalog = catalog_for(&state, &[input]).await.unwrap();
    let provider = catalog.providers.iter().find(|p| p.id == "cp-ant").unwrap();
    assert!(provider.error.is_none());
    assert_eq!(
        *seen.0.lock().unwrap(),
        (
            Some("sk-ant-test".to_string()),
            Some("2023-06-01".to_string())
        )
    );
    let model = &provider.models[0];
    assert_eq!(model.provider_model_id, "claude-sonnet-4-5");
    assert_eq!(model.display_name, "Claude Sonnet 4.5");
    // Loopback mock host is not api.anthropic.com, so no fabricated known limit.
    assert_eq!(model.context_max, None);
}

#[tokio::test]
async fn apply_settings_reconfigures_egress_and_keep_alive_coherently() {
    let dir = tempfile::tempdir().unwrap();
    let persistence =
        Arc::new(Persistence::new(dir.path().join("config"), dir.path().join("data")).unwrap());
    let store = WorkspaceStore::load(persistence);
    let state = AppState::with_settings(&AppSettings::default())
        .with_secrets(Secrets::with_store(Arc::new(MemoryStore::default())));

    let srv = mock_ollama(ollama_router(OllamaMock {
        tags: Arc::new(Mutex::new(tags_fixture("d1"))),
        show_calls: Arc::default(),
    }))
    .await;

    let mut next = store.settings();
    next.ollama_base_url = srv.base_url.clone();
    next.allow_remote_ollama = false;
    next.keep_alive = "30m".into();
    let saved = apply_settings(&state, &store, &next).unwrap();
    assert_eq!(saved.keep_alive, "30m");
    assert_eq!(state.keep_alive(), "30m");
    assert_eq!(
        state
            .ollama
            .egress()
            .ollama_base()
            .as_str()
            .trim_end_matches('/'),
        srv.base_url.trim_end_matches('/')
    );
    assert!(!state.ollama.egress().is_remote());

    // Remote HTTP without allow_remote rejects before saving anything (keep_alive unchanged).
    let mut bad = next.clone();
    bad.ollama_base_url = "http://10.0.0.5:11434".into();
    bad.allow_remote_ollama = false;
    bad.keep_alive = "0".into();
    assert!(matches!(
        apply_settings(&state, &store, &bad),
        Err(AppError::PermissionDenied(_))
    ));
    assert_eq!(state.keep_alive(), "30m");
    assert_eq!(store.settings().ollama_base_url, srv.base_url);

    // Invalid keep_alive never reaches state either.
    let mut bad_keep = next.clone();
    bad_keep.keep_alive = "forever".into();
    assert!(matches!(
        apply_settings(&state, &store, &bad_keep),
        Err(AppError::Config(_))
    ));
    assert_eq!(state.keep_alive(), "30m");

    // Enabling remote applies the remote endpoint.
    let mut remote = bad.clone();
    remote.allow_remote_ollama = true;
    remote.keep_alive = "0".into();
    apply_settings(&state, &store, &remote).unwrap();
    assert!(state.ollama.egress().is_remote());
    assert_eq!(state.keep_alive(), "0");
    assert!(store.settings().allow_remote_ollama);
}

#[tokio::test]
async fn local_show_failure_keeps_model_with_metadata_error() {
    // Router where one model's show fails; catalog stays useful.
    let mock = OllamaMock {
        tags: Arc::new(Mutex::new(json!({
            "models": [
                { "name": "chat:latest", "model": "chat:latest", "digest": "d1", "size": 1000, "details": {} },
                { "name": "broken:latest", "model": "broken:latest", "digest": "d2", "size": 1000, "details": {} }
            ]
        }))),
        show_calls: Arc::default(),
    };
    let srv = mock_ollama(ollama_router(mock)).await;
    let state = state_with_base(&srv.base_url);
    let catalog = catalog_for(&state, &[]).await.unwrap();
    let local = &catalog.providers[0];
    let broken = local
        .models
        .iter()
        .find(|m| m.id == "broken:latest")
        .expect("broken model stays visible with an error");
    assert!(broken.metadata_error.is_some());
    assert!(
        broken.capabilities.completion,
        "unknown metadata keeps model selectable"
    );
    assert!(local.models.iter().any(|m| m.id == "chat:latest"));
}

#[tokio::test]
async fn body_parse_handles_extra_fields_and_keeps_old_envelope_errors() {
    // Sanity check the public parser used by provider_models without a server.
    let body = br#"{"data":[{"id":"b"},{"id":"a"},{"id":"a"}]}"#;
    let ids =
        slate_lib::services::provider_catalog::parse_models(ProviderKind::Openai, body).unwrap();
    assert_eq!(ids, ["a", "b"]);
    let err = slate_lib::services::provider_catalog::parse_catalog_models(
        ProviderKind::Openai,
        "https://custom.example/v1",
        "cp",
        b"not json",
    )
    .unwrap_err();
    assert!(matches!(err, AppError::Config(_)));
    // Ensure axum Body/Json imports are used in every cfg path.
    let _ = Body::empty();
}
