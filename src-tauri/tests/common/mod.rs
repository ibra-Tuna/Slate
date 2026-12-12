//! Shared test helpers (`src-tauri/tests/common/mod.rs` in the app).
//! `mock_ollama(routes)` serves an axum Router on 127.0.0.1:0 — never a real Ollama.
#![allow(dead_code)]

use std::net::SocketAddr;
use std::time::Duration;

use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{Value, json};

pub struct MockOllama {
    pub addr: SocketAddr,
    pub base_url: String,
    handle: tokio::task::JoinHandle<()>,
}

impl Drop for MockOllama {
    fn drop(&mut self) {
        self.handle.abort();
    }
}

/// Serve `routes` on a fresh loopback port.
pub async fn mock_ollama(routes: Router) -> MockOllama {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    serve_on(listener, routes)
}

fn serve_on(listener: tokio::net::TcpListener, routes: Router) -> MockOllama {
    let addr = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move {
        axum::serve(listener, routes).await.unwrap();
    });
    MockOllama {
        addr,
        base_url: format!("http://{addr}"),
        handle,
    }
}

/// A loopback port with nothing listening (connection refused).
pub fn free_port() -> u16 {
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    l.local_addr().unwrap().port()
}

/// Start serving `routes` on `port` after `delay` (simulates a daemon that comes up later).
pub fn mock_ollama_later(
    port: u16,
    delay: Duration,
    routes: Router,
) -> tokio::task::JoinHandle<MockOllama> {
    tokio::spawn(async move {
        tokio::time::sleep(delay).await;
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
            .await
            .unwrap();
        serve_on(listener, routes)
    })
}

pub fn version_route(router: Router) -> Router {
    router.route(
        "/api/version",
        get(|| async { Json(json!({"version": "0.40.13"})) }),
    )
}

/// Router that answers /api/version, /api/tags, /api/show, /api/ps with fixed JSON.
pub fn fixture_router(show: Value, ps: Value) -> Router {
    let tags = json!({"models": [{
        "name": "karen-chat:latest", "model": "karen-chat:latest",
        "modified_at": "2026-12-01T10:00:00.000000+01:00", "size": 2_710_000_000u64,
        "digest": "abc", "details": {"format":"gguf","family":"qwen35","families":["qwen35"],
        "parameter_size":"4.2B","quantization_level":"Q4_K_M"}
    }]});
    version_route(Router::new())
        .route("/api/tags", get(move || async move { Json(tags) }))
        .route(
            "/api/show",
            post(move |Json(body): Json<Value>| async move {
                if body["model"] == "missing" {
                    (
                        StatusCode::NOT_FOUND,
                        Json(json!({"error": "model 'missing' not found"})),
                    )
                } else {
                    (StatusCode::OK, Json(show))
                }
            }),
        )
        .route("/api/ps", get(move || async move { Json(ps) }))
}
