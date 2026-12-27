//! Task 0.3 tests: metadata client, egress, daemon adoption. All against a mock server.
mod common;

use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use common::*;
use serde_json::{Value, json};
use slate_lib::error::AppError;
use slate_lib::services::http_egress::HttpEgress;
use slate_lib::services::ollama_daemon::{DaemonConfig, OllamaDaemon, Ownership};
use slate_lib::services::ollama_meta::{CapabilityExt, OllamaMeta};

fn meta_for(base: &str) -> OllamaMeta {
    OllamaMeta::new(HttpEgress::new(base, false).unwrap())
}

fn ps_fixture(size: u64, vram: u64) -> Value {
    json!({"models":[{"name":"slate-chat:latest","model":"slate-chat:latest","size":size,
        "digest":"abc","details":{},"expires_at":"2026-12-11T12:30:00.000Z",
        "size_vram":vram,"context_length":4096}]})
}

fn show_full() -> Value {
    json!({
        "capabilities":["completion","thinking","vision","tools"],
        "thinking":{"values":[false,true],"default":true},
        "details":{"parameter_size":"4.2B","quantization_level":"Q4_K_M"},
        "model_info":{"gemma4.context_length":131072}
    })
}

#[tokio::test]
async fn show_model_maps_capabilities_and_context() {
    let srv = mock_ollama(fixture_router(show_full(), ps_fixture(1, 1))).await;
    let caps = meta_for(&srv.base_url).show_model("gemma4").await.unwrap();
    assert!(caps.supports_tools());
    assert!(caps.supports_vision());
    assert!(caps.supports_thinking());
    assert!(caps.supports_completion());
    assert_eq!(caps.max_context_length, Some(131072));
    assert_eq!(caps.thinking_values, vec![json!(false), json!(true)]);
    assert_eq!(caps.thinking_default, Some(json!(true)));
    assert_eq!(caps.parameter_size.as_deref(), Some("4.2B"));
    assert_eq!(caps.quantization_level.as_deref(), Some("Q4_K_M"));
    assert_eq!(caps.fit_context, None);
    assert_eq!(caps.name, "gemma4");
    assert!(caps.thinking_toggle_visible());
}

#[tokio::test]
async fn show_model_values_false_hides_thinking() {
    let show = json!({"capabilities":["completion","thinking"],"thinking":{"values":[false]},"model_info":{}});
    let srv = mock_ollama(fixture_router(show, ps_fixture(1, 1))).await;
    let caps = meta_for(&srv.base_url).show_model("m").await.unwrap();
    assert_eq!(caps.thinking_values, vec![json!(false)]);
    assert!(!caps.thinking_toggle_visible());
    assert_eq!(caps.max_context_length, None);
}

#[tokio::test]
async fn show_model_unknown_is_model_not_found() {
    let srv = mock_ollama(fixture_router(show_full(), ps_fixture(1, 1))).await;
    let err = meta_for(&srv.base_url)
        .show_model("missing")
        .await
        .unwrap_err();
    assert!(
        matches!(err, AppError::ModelNotFound(ref m) if m.contains("missing")),
        "{err:?}"
    );
}

#[tokio::test]
async fn ps_maps_vram() {
    let srv = mock_ollama(fixture_router(
        show_full(),
        ps_fixture(5333539264, 5333539264),
    ))
    .await;
    let running = meta_for(&srv.base_url).list_running_models().await.unwrap();
    assert_eq!(running.len(), 1);
    let m = &running[0];
    assert!(m.fully_on_gpu);
    assert_eq!(m.size_bytes, 5333539264);
    assert_eq!(m.size_vram_bytes, 5333539264);
    assert_eq!(m.context_length, 4096);
    assert_eq!(m.expires_at, "2026-12-11T12:30:00.000Z");

    let srv = mock_ollama(fixture_router(
        show_full(),
        ps_fixture(5333539264, 4000000000),
    ))
    .await;
    let running = meta_for(&srv.base_url).list_running_models().await.unwrap();
    assert!(!running[0].fully_on_gpu);
}

#[tokio::test]
async fn list_models_maps_tags() {
    let srv = mock_ollama(fixture_router(show_full(), ps_fixture(1, 1))).await;
    let meta = meta_for(&srv.base_url);
    let models = meta.list_models().await.unwrap();
    assert_eq!(models.len(), 1);
    assert_eq!(models[0].name, "slate-chat:latest");
    assert_eq!(models[0].size_bytes, 2_710_000_000);
    assert_eq!(models[0].details.family.as_deref(), Some("qwen35"));
    assert_eq!(
        models[0].details.quantization_level.as_deref(),
        Some("Q4_K_M")
    );
    assert!(meta.health_check().await);
    assert_eq!(meta.check_version().await.unwrap(), "0.40.13");
}

#[tokio::test]
async fn old_daemon_version_is_rejected() {
    let r = Router::new().route(
        "/api/version",
        axum::routing::get(|| async { Json(json!({"version":"0.8.1"})) }),
    );
    let srv = mock_ollama(r).await;
    assert!(matches!(
        meta_for(&srv.base_url).check_version().await,
        Err(AppError::Config(_))
    ));
}

#[tokio::test]
async fn unload_sends_keep_alive_zero() {
    let seen: Arc<Mutex<Option<Value>>> = Arc::default();
    let seen2 = seen.clone();
    let r = Router::new().route(
        "/api/generate",
        post(move |Json(body): Json<Value>| {
            let seen = seen2.clone();
            async move {
                *seen.lock().unwrap() = Some(body.clone());
                if body["model"] == "missing" {
                    (StatusCode::NOT_FOUND, Json(json!({"error":"model \"missing\" not found, try pulling it first"})))
                } else {
                    (StatusCode::OK, Json(json!({"model":body["model"],"response":"","done":true,"done_reason":"unload"})))
                }
            }
        }),
    );
    let srv = mock_ollama(r).await;
    let meta = meta_for(&srv.base_url);
    meta.unload_model("slate-chat").await.unwrap();
    let body = seen.lock().unwrap().clone().unwrap();
    assert_eq!(body["model"], "slate-chat");
    assert_eq!(body["keep_alive"], 0);
    assert!(body.get("prompt").is_none() || body["prompt"] == "");
    assert!(matches!(
        meta.unload_model("missing").await,
        Err(AppError::ModelNotFound(_))
    ));
    assert!(matches!(
        meta.unload_model("  ").await,
        Err(AppError::Config(_))
    ));
}

#[tokio::test]
async fn warm_model_sends_empty_prompt_and_typed_keep_alive() {
    let seen: Arc<Mutex<Vec<Value>>> = Arc::default();
    let seen2 = seen.clone();
    let r = Router::new().route(
        "/api/generate",
        post(move |Json(body): Json<Value>| {
            let seen = seen2.clone();
            async move {
                seen.lock().unwrap().push(body.clone());
                if body["model"] == "missing" {
                    (
                        StatusCode::NOT_FOUND,
                        Json(json!({"error":"model \"missing\" not found, try pulling it first"})),
                    )
                } else {
                    (
                        StatusCode::OK,
                        Json(json!({"model":body["model"],"response":"","done":true,"done_reason":"load"})),
                    )
                }
            }
        }),
    );
    let srv = mock_ollama(r).await;
    let meta = meta_for(&srv.base_url);
    meta.warm_model("slate-chat", Some("30m")).await.unwrap();
    meta.warm_model("slate-chat", Some("0")).await.unwrap();
    meta.warm_model("slate-chat", Some("-1")).await.unwrap();
    meta.warm_model("slate-chat", Some("300")).await.unwrap();
    meta.warm_model("slate-chat", None).await.unwrap();
    let bodies = seen.lock().unwrap().clone();
    assert_eq!(bodies.len(), 5);
    for body in &bodies[..5] {
        assert_eq!(body["model"], "slate-chat");
        assert_eq!(body["prompt"], "");
        assert_eq!(body["stream"], false);
    }
    assert_eq!(bodies[0]["keep_alive"], "30m");
    assert_eq!(bodies[1]["keep_alive"], json!(0));
    assert_eq!(bodies[2]["keep_alive"], json!(-1));
    assert_eq!(bodies[3]["keep_alive"], json!(300));
    assert!(bodies[4].get("keep_alive").is_none());
    assert!(matches!(
        meta.warm_model("missing", None).await,
        Err(AppError::ModelNotFound(_))
    ));
    assert!(matches!(
        meta.warm_model("  ", None).await,
        Err(AppError::Config(_))
    ));
}

#[tokio::test]
async fn server_error_maps_to_http_with_message() {
    let r = Router::new().route(
        "/api/show",
        post(|| async {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({"error":"llama runner crashed"})),
            )
        }),
    );
    let srv = mock_ollama(r).await;
    let err = meta_for(&srv.base_url).show_model("x").await.unwrap_err();
    assert!(
        matches!(err, AppError::Http(ref m) if m.contains("llama runner crashed")),
        "{err:?}"
    );
}

#[tokio::test]
async fn unreachable_daemon_maps_to_ollama_unavailable() {
    let meta = meta_for(&format!("http://127.0.0.1:{}", free_port()));
    assert!(!meta.health_check().await);
    assert!(matches!(
        meta.list_models().await,
        Err(AppError::OllamaUnavailable(_))
    ));
}

#[tokio::test]
async fn reconfigure_switches_base_url() {
    let a = mock_ollama(fixture_router(show_full(), ps_fixture(1, 1))).await;
    let meta = meta_for(&format!("http://127.0.0.1:{}", free_port()));
    assert!(!meta.health_check().await);
    meta.reconfigure(HttpEgress::new(&a.base_url, false).unwrap());
    assert!(meta.health_check().await);
}

#[test]
fn egress_rejects_other_hosts() {
    let e = HttpEgress::new("http://localhost:11434", false).unwrap();
    let other = url::Url::parse("http://example.com/api/tags").unwrap();
    assert!(matches!(
        e.client_for(&other),
        Err(AppError::PermissionDenied(_))
    ));
    let other_port = url::Url::parse("http://localhost:8080/api/tags").unwrap();
    assert!(matches!(
        e.client_for(&other_port),
        Err(AppError::PermissionDenied(_))
    ));
    assert!(e.client_for(&e.ollama_url("api/tags").unwrap()).is_ok());

    assert!(matches!(
        HttpEgress::new("http://10.0.0.5:11434", false),
        Err(AppError::PermissionDenied(_))
    ));
    let remote = HttpEgress::new("http://10.0.0.5:11434", true).unwrap();
    assert!(remote.is_remote());
    assert!(
        remote
            .client_for(&remote.ollama_url("api/ps").unwrap())
            .is_ok()
    );
    assert!(remote.client_for(&other).is_err());
}

// ---------------------------------------------------------------- daemon

fn sh_config(script: &str) -> DaemonConfig {
    DaemonConfig {
        program: "sh".into(),
        args: vec!["-c".into(), script.into()],
        poll_attempts: 20,
        poll_interval: Duration::from_millis(100),
        ping_timeout: Duration::from_millis(500),
        ..DaemonConfig::default()
    }
}

#[tokio::test]
async fn running_daemon_is_adopted_and_never_stopped() {
    let srv = mock_ollama(fixture_router(show_full(), ps_fixture(1, 1))).await;
    let meta = meta_for(&srv.base_url);
    let dir = tempfile::tempdir().unwrap();
    let marker = dir.path().join("spawned");
    let daemon = OllamaDaemon::new(sh_config(&format!("touch '{}'", marker.display())));
    assert_eq!(
        daemon.ensure_running(&meta).await.unwrap(),
        Ownership::Adopted
    );
    daemon.shutdown().await;
    assert!(
        meta.health_check().await,
        "adopted daemon must survive shutdown"
    );
    assert!(!marker.exists(), "must not spawn when a daemon answers");
}

#[cfg(unix)]
#[tokio::test]
async fn unreachable_daemon_is_spawned_only_when_local() {
    let dir = tempfile::tempdir().unwrap();
    let marker = dir.path().join("spawned");
    // TEST-NET-1 (RFC 5737): never routable, so the ping fails.
    let meta = OllamaMeta::new(HttpEgress::new("http://192.0.2.1:11434", true).unwrap());
    let daemon = OllamaDaemon::new(sh_config(&format!("touch '{}'", marker.display())));
    let err = daemon.ensure_running(&meta).await.unwrap_err();
    assert!(matches!(err, AppError::OllamaUnavailable(_)), "{err:?}");
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(
        !marker.exists(),
        "remote base URL must never spawn a local daemon"
    );

    // Same config with a loopback URL does spawn (and fails because `sh` is not Ollama).
    let meta = meta_for(&format!("http://127.0.0.1:{}", free_port()));
    let err = daemon.ensure_running(&meta).await.unwrap_err();
    assert!(matches!(err, AppError::OllamaUnavailable(_)), "{err:?}");
    assert!(marker.exists(), "loopback base URL spawns");
}

#[cfg(unix)]
#[tokio::test]
async fn address_in_use_adopts_daemon() {
    let port = free_port();
    let base = format!("http://127.0.0.1:{port}");
    let meta = meta_for(&base);
    // Another daemon is still starting: it binds the port 400 ms from now.
    let later = mock_ollama_later(
        port,
        Duration::from_millis(400),
        fixture_router(show_full(), ps_fixture(1, 1)),
    );
    let daemon = OllamaDaemon::new(sh_config(&format!(
        "echo 'Error: listen tcp 127.0.0.1:{port}: bind: address already in use' >&2; exit 1"
    )));
    assert_eq!(
        daemon.ensure_running(&meta).await.unwrap(),
        Ownership::Adopted
    );
    assert_eq!(daemon.ownership().await, Some(Ownership::Adopted));
    let _srv = later.await.unwrap();
}

#[cfg(unix)]
#[tokio::test]
async fn spawned_daemon_is_owned_gets_env_and_is_stopped() {
    let port = free_port();
    let base = format!("http://127.0.0.1:{port}");
    let meta = meta_for(&base);
    let dir = tempfile::tempdir().unwrap();
    let envfile = dir.path().join("env");
    let pidfile = dir.path().join("pid");
    // Fake `ollama serve`: records env + pid, then idles; the "daemon" HTTP side is the mock.
    let later = mock_ollama_later(
        port,
        Duration::from_millis(300),
        fixture_router(show_full(), ps_fixture(1, 1)),
    );
    let daemon = OllamaDaemon::new(sh_config(&format!(
        "env > '{}'; echo $$ > '{}'; exec sleep 60",
        envfile.display(),
        pidfile.display()
    )));
    assert_eq!(
        daemon.ensure_running(&meta).await.unwrap(),
        Ownership::Owned
    );
    // Second call: still ours.
    assert_eq!(
        daemon.ensure_running(&meta).await.unwrap(),
        Ownership::Owned
    );
    let env = std::fs::read_to_string(&envfile).unwrap();
    assert!(
        env.contains(&format!("OLLAMA_HOST=127.0.0.1:{port}")),
        "{env}"
    );
    assert!(env.contains("OLLAMA_NUM_PARALLEL=1"));
    assert!(env.contains("OLLAMA_MAX_LOADED_MODELS=1"));
    assert!(env.contains("OLLAMA_KEEP_ALIVE=30m"));
    let pid: i32 = std::fs::read_to_string(&pidfile)
        .unwrap()
        .trim()
        .parse()
        .unwrap();
    assert!(alive(pid));
    daemon.shutdown().await;
    assert!(!alive(pid), "owned daemon must be stopped on shutdown");
    let _srv = later.await.unwrap();
}

#[cfg(unix)]
fn alive(pid: i32) -> bool {
    // A zombie counts as dead.
    match std::fs::read_to_string(format!("/proc/{pid}/stat")) {
        Ok(s) => !s
            .rsplit(')')
            .next()
            .unwrap_or("")
            .trim_start()
            .starts_with('Z'),
        Err(_) => unsafe { libc::kill(pid, 0) == 0 },
    }
}
