//! Launch warm-up: every installed local model is loaded in order (default model last), remote
//! and cloud models are skipped, and failures never prevent the remaining work.

mod common;

use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::routing::{get, post};
use axum::{Json, Router};
use common::*;
use serde_json::{Value, json};
use slate_lib::models::AppSettings;
use slate_lib::services::boot_warmup::warm_all;
use slate_lib::state::AppState;

#[tokio::test]
async fn warm_all_loads_installed_local_models_with_default_last() {
    let requests: Arc<Mutex<Vec<Value>>> = Arc::default();
    let requests2 = requests.clone();
    let tags = json!({"models": [
        {"name": "slate-chat:latest", "model": "slate-chat:latest", "size": 1, "details": {}},
        {"name": "slate-vision:latest", "model": "slate-vision:latest", "size": 1, "details": {}},
        {"name": "slate-router:latest", "model": "slate-router:latest", "size": 1, "details": {}},
        {"name": "gpt-oss:120b-cloud", "model": "gpt-120b-cloud", "size": 0, "details": {}, "remote_host": "ollama.com"}
    ]});
    let routes = version_route(Router::new())
        .route("/api/tags", get(move || async move { Json(tags) }))
        .route(
            "/api/generate",
            post(move |Json(body): Json<Value>| {
                let requests = requests2.clone();
                async move {
                    requests.lock().unwrap().push(body.clone());
                    Json(json!({"model": body["model"], "response": "", "done": true}))
                }
            }),
        );
    let srv = mock_ollama(routes).await;
    let settings = AppSettings {
        ollama_base_url: srv.base_url.clone(),
        default_model: Some("slate-vision".into()),
        keep_alive: "30m".into(),
        // Keep the integration test off the machine's real ONNX voice files.
        model_root: std::env::temp_dir()
            .join("slate-missing-model-root-for-warm-test")
            .to_string_lossy()
            .into_owned(),
        ..AppSettings::default()
    };
    let state = AppState::with_settings(&settings);
    let warmed = warm_all(&state, &settings).await;
    let seen: Vec<String> = requests
        .lock()
        .unwrap()
        .iter()
        .map(|body| body["model"].as_str().unwrap_or("").to_string())
        .collect();
    // Cloud aliases are never warmed; helpers unload after loading; the saved default is loaded
    // last with the configured keep-alive so it stays resident.
    assert_eq!(seen.last().map(String::as_str), Some("slate-vision:latest"));
    assert_eq!(seen.len(), 3, "{seen:?}");
    assert!(!seen.iter().any(|n| n.contains("cloud")), "{seen:?}");
    assert_eq!(warmed.len(), 3, "{warmed:?}");
    assert!(warmed.iter().any(|w| w == "model:slate-vision:latest"));
    let bodies = requests.lock().unwrap().clone();
    assert_eq!(bodies.len(), 3);
    assert!(bodies[..2].iter().all(|b| b["keep_alive"] == json!(0)));
    assert_eq!(bodies[2]["keep_alive"], "30m");
    // Keep loaded forever must be a JSON number, not a duration string.
    let requests_numeric: Arc<Mutex<Vec<Value>>> = Arc::default();
    let numeric_requests = requests_numeric.clone();
    let srv2 = mock_ollama(
        version_route(Router::new())
            .route(
                "/api/tags",
                get(|| async {
                    Json(json!({"models": [
                        {"name": "slate-chat:latest", "model": "slate-chat:latest", "size": 1, "details": {}}
                    ]}))
                }),
            )
            .route(
                "/api/generate",
                post(move |Json(body): Json<Value>| {
                    let requests = numeric_requests.clone();
                    async move {
                        requests.lock().unwrap().push(body.clone());
                        Json(json!({"model": body["model"], "response": "", "done": true}))
                    }
                }),
            ),
    )
    .await;
    let numeric = AppSettings {
        ollama_base_url: srv2.base_url.clone(),
        keep_alive: "-1".into(),
        model_root: std::env::temp_dir()
            .join("slate-missing-model-root-for-warm-test")
            .to_string_lossy()
            .into_owned(),
        ..AppSettings::default()
    };
    let numeric_state = AppState::with_settings(&numeric);
    let _ = warm_all(&numeric_state, &numeric).await;
    let bodies = requests_numeric.lock().unwrap().clone();
    assert_eq!(bodies.len(), 1);
    assert_eq!(bodies[0]["keep_alive"], json!(-1));
}

#[tokio::test]
async fn warm_all_returns_and_logs_when_daemon_is_unreachable() {
    // TEST-NET-1 (RFC 5737): never routable, and a remote URL is never spawned by Slate.
    let settings = AppSettings {
        ollama_base_url: "http://192.0.2.1:11434".into(),
        allow_remote_ollama: true,
        model_root: std::env::temp_dir()
            .join("slate-missing-model-root-for-warm-test")
            .to_string_lossy()
            .into_owned(),
        ..AppSettings::default()
    };
    let state = AppState::with_settings(&settings);
    let warmed = tokio::time::timeout(Duration::from_secs(10), warm_all(&state, &settings))
        .await
        .expect("warm_all must not hang when Ollama is down");
    assert!(warmed.is_empty());
}
