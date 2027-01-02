//! Task 1.3: `stream_chat_turn` against a mock NDJSON server (no real Ollama).
mod common;

use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use axum::http::{StatusCode, header};
use axum::response::Response;
use axum::routing::{get, post};
use axum::{Json, Router};
use common::*;
use futures_util::stream;
use serde_json::{Value, json};
use slate_lib::error::AppError;
use slate_lib::models::{ApiMessage, AppSettings, ChatRequest, OllamaStreamChunk};
use slate_lib::services::ollama_bridge::stream_chat_turn;
use slate_lib::state::AppState;
use tokio_util::sync::CancellationToken;

fn state_for(base: &str) -> AppState {
    AppState::with_settings(&AppSettings {
        ollama_base_url: base.into(),
        ..AppSettings::default()
    })
}

fn request(model: &str) -> ChatRequest {
    ChatRequest {
        tab_id: "tab".into(),
        conversation_id: "c".into(),
        model: model.into(),
        messages: vec![ApiMessage {
            role: "user".into(),
            content: "hi".into(),
            thinking: None,
            images: vec![],
            tool_calls: None,
            tool_name: None,
        }],
        context_length: 8192,
        think: Some(json!("on")),
        cloud: None,
        compaction: None,
    }
}

fn show_ok() -> Value {
    json!({"capabilities":["completion","thinking"],"thinking":{"values":[false,true]},
           "model_info":{"qwen.context_length":131072}})
}

/// Router whose `/api/chat` replies with `parts` as separate body chunks (each its own frame),
/// recording the request bodies it saw.
fn chat_router(parts: Vec<Vec<u8>>, seen: Arc<Mutex<Vec<Value>>>) -> Router {
    Router::new()
        .route("/api/show", post(|| async { Json(show_ok()) }))
        .route(
            "/api/chat",
            post(move |Json(body): Json<Value>| {
                let parts = parts.clone();
                let seen = seen.clone();
                async move {
                    seen.lock().unwrap().push(body);
                    let s = stream::iter(parts.into_iter().map(Ok::<_, std::io::Error>));
                    Response::builder()
                        .header(header::CONTENT_TYPE, "application/x-ndjson")
                        .body(Body::from_stream(s))
                        .unwrap()
                }
            }),
        )
}

async fn collect(
    state: &AppState,
    req: &ChatRequest,
) -> (Vec<OllamaStreamChunk>, Result<(), AppError>) {
    let cancel = CancellationToken::new();
    collect_with(state, req, &cancel).await
}

async fn collect_with(
    state: &AppState,
    req: &ChatRequest,
    cancel: &CancellationToken,
) -> (Vec<OllamaStreamChunk>, Result<(), AppError>) {
    let mut got = Vec::new();
    let r = stream_chat_turn(state, req, cancel, &mut |c| {
        got.push(c);
        Ok(())
    })
    .await;
    (got, r)
}

#[tokio::test]
async fn streams_thinking_text_and_done_even_when_chunks_split_mid_line() {
    let ndjson = concat!(
        r#"{"message":{"thinking":"hm "}}"#,
        "\n",
        r#"{"message":{"content":"Hel"}}"#,
        "\n",
        r#"{"message":{"content":"lo é"}}"#,
        "\n",
        r#"{"done":true,"prompt_eval_count":4,"eval_count":2,"eval_duration":10,"total_duration":20}"#,
        "\n",
    );
    // 7-byte body chunks cut lines (and the multi-byte "é") apart.
    let parts: Vec<Vec<u8>> = ndjson.as_bytes().chunks(7).map(<[u8]>::to_vec).collect();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let srv = mock_ollama(chat_router(parts, seen.clone())).await;
    let state = state_for(&srv.base_url);
    let (got, r) = collect(&state, &request("slate-chat")).await;
    r.unwrap();
    assert_eq!(got[0], OllamaStreamChunk::ThinkingDelta("hm ".into()));
    let text: String = got
        .iter()
        .filter_map(|c| {
            if let OllamaStreamChunk::TextDelta(t) = c {
                Some(t.as_str())
            } else {
                None
            }
        })
        .collect();
    assert_eq!(text, "Hello é");
    let OllamaStreamChunk::Done(u) = got.last().unwrap() else {
        panic!("{got:?}")
    };
    assert_eq!(
        (
            u.prompt_eval_count,
            u.eval_count,
            u.prompt_eval_cached_count
        ),
        (4, 2, None)
    );

    let body = seen.lock().unwrap()[0].clone();
    assert_eq!(body["model"], "slate-chat");
    assert_eq!(body["stream"], true);
    assert_eq!(body["think"], true);
    assert_eq!(body["options"]["num_ctx"], 8192);
    assert_eq!(body["messages"][0]["role"], "system");
}

#[tokio::test]
async fn missing_model_is_model_not_found() {
    let router = Router::new().route(
        "/api/show",
        post(|| async {
            (
                StatusCode::NOT_FOUND,
                Json(json!({"error":"model 'nope' not found"})),
            )
        }),
    );
    let srv = mock_ollama(router).await;
    let (got, r) = collect(&state_for(&srv.base_url), &request("nope")).await;
    r.unwrap();
    let [OllamaStreamChunk::Error(e)] = got.as_slice() else {
        panic!("{got:?}")
    };
    assert_eq!(e.kind, "ModelNotFound");
}

#[tokio::test]
async fn chat_404_maps_to_model_not_found() {
    let router = Router::new()
        .route("/api/show", post(|| async { Json(show_ok()) }))
        .route(
            "/api/chat",
            post(|| async {
                (
                    StatusCode::NOT_FOUND,
                    Json(json!({"error":"model 'm' not found"})),
                )
            }),
        );
    let srv = mock_ollama(router).await;
    let (got, _) = collect(&state_for(&srv.base_url), &request("m")).await;
    let [OllamaStreamChunk::Error(e)] = got.as_slice() else {
        panic!("{got:?}")
    };
    assert_eq!(e.kind, "ModelNotFound");
}

#[tokio::test]
async fn daemon_down_is_ollama_unavailable() {
    let base = format!("http://127.0.0.1:{}", free_port());
    let (got, r) = collect(&state_for(&base), &request("slate-chat")).await;
    r.unwrap();
    let [OllamaStreamChunk::Error(e)] = got.as_slice() else {
        panic!("{got:?}")
    };
    assert_eq!(e.kind, "OllamaUnavailable");
}

#[tokio::test]
async fn http_500_and_inline_error_and_truncated_stream() {
    // 500
    let router = Router::new()
        .route("/api/show", post(|| async { Json(show_ok()) }))
        .route(
            "/api/chat",
            post(|| async {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({"error":"boom"})),
                )
            }),
        );
    let srv = mock_ollama(router).await;
    let (got, _) = collect(&state_for(&srv.base_url), &request("m")).await;
    let [OllamaStreamChunk::Error(e)] = got.as_slice() else {
        panic!("{got:?}")
    };
    assert_eq!(e.kind, "Http");

    // error line mid-stream
    let parts =
        vec![b"{\"message\":{\"content\":\"a\"}}\n{\"error\":\"out of memory\"}\n".to_vec()];
    let srv = mock_ollama(chat_router(parts, Arc::default())).await;
    let (got, _) = collect(&state_for(&srv.base_url), &request("m")).await;
    assert!(matches!(got[0], OllamaStreamChunk::TextDelta(_)));
    let OllamaStreamChunk::Error(e) = got.last().unwrap() else {
        panic!()
    };
    assert_eq!(e.kind, "Http");

    // stream ends without done
    let parts = vec![b"{\"message\":{\"content\":\"a\"}}\n".to_vec()];
    let srv = mock_ollama(chat_router(parts, Arc::default())).await;
    let (got, _) = collect(&state_for(&srv.base_url), &request("m")).await;
    let OllamaStreamChunk::Error(e) = got.last().unwrap() else {
        panic!("{got:?}")
    };
    assert_eq!(e.kind, "Http");
}

#[tokio::test]
async fn cancellation_stops_a_stalled_stream_with_stream_aborted() {
    // sends one line, then hangs forever
    let router = Router::new()
        .route("/api/show", post(|| async { Json(show_ok()) }))
        .route(
            "/api/chat",
            post(|| async {
                let first = stream::once(async {
                    Ok::<_, std::io::Error>(b"{\"message\":{\"content\":\"a\"}}\n".to_vec())
                });
                let rest = stream::once(async {
                    tokio::time::sleep(Duration::from_secs(3600)).await;
                    Ok::<_, std::io::Error>(Vec::new())
                });
                use futures_util::StreamExt;
                Response::builder()
                    .body(Body::from_stream(first.chain(rest)))
                    .unwrap()
            }),
        )
        .route(
            "/api/version",
            get(|| async { Json(json!({"version":"0.40.0"})) }),
        );
    let srv = mock_ollama(router).await;
    let state = Arc::new(state_for(&srv.base_url));
    let run = state.begin("tab");
    // Wait until the first chunk has actually been delivered before cancelling; a fixed sleep
    // races slow Windows CI startup (show/preflight/connect) and can abort with no chunks.
    let (first_tx, first_rx) = tokio::sync::oneshot::channel::<()>();
    let canceller = state.clone();
    tokio::spawn(async move {
        let _ = first_rx.await;
        assert!(canceller.cancel("tab"));
    });
    let mut got = Vec::new();
    let mut first_tx = Some(first_tx);
    let r = tokio::time::timeout(Duration::from_secs(10), async {
        stream_chat_turn(&state, &request("m"), &run, &mut |c| {
            got.push(c);
            if let Some(tx) = first_tx.take() {
                let _ = tx.send(());
            }
            Ok(())
        })
        .await
    })
    .await
    .expect("cancel must unblock the stream");
    assert!(matches!(r, Err(AppError::StreamAborted(_))), "{r:?}");
    assert_eq!(got, vec![OllamaStreamChunk::TextDelta("a".into())]);
}

#[tokio::test]
async fn pre_cancelled_token_sends_nothing() {
    let srv = mock_ollama(chat_router(vec![], Arc::default())).await;
    let cancel = CancellationToken::new();
    cancel.cancel();
    let (got, r) = collect_with(&state_for(&srv.base_url), &request("m"), &cancel).await;
    assert!(got.is_empty());
    assert!(matches!(r, Err(AppError::StreamAborted(_))));
}

#[tokio::test]
async fn failing_sink_stops_the_stream_with_its_error() {
    let parts = vec![b"{\"message\":{\"content\":\"a\"}}\n{\"done\":true}\n".to_vec()];
    let srv = mock_ollama(chat_router(parts, Arc::default())).await;
    let state = state_for(&srv.base_url);
    let r = stream_chat_turn(
        &state,
        &request("m"),
        &CancellationToken::new(),
        &mut |_| Err(AppError::Internal("webview gone".into())),
    )
    .await;
    assert_eq!(r, Err(AppError::Internal("webview gone".into())));
}

#[tokio::test]
async fn list_models_puts_slate_unified_first() {
    let models: Vec<Value> = [
        "aaa:latest",
        "slate-router:latest",
        "slate-unified:latest",
    ]
    .iter()
    .map(|n| json!({"name": n, "model": n, "modified_at": "2026-12-01T10:00:00Z", "size": 1, "digest": "d", "details": {}}))
    .collect();
    let tags = json!({ "models": models });
    let router = Router::new().route("/api/tags", get(move || async move { Json(tags) }));
    let srv = mock_ollama(router).await;
    let names: Vec<_> = state_for(&srv.base_url)
        .ollama
        .list_models()
        .await
        .unwrap()
        .into_iter()
        .map(|m| m.name)
        .collect();
    assert_eq!(
        names,
        ["slate-unified:latest", "aaa:latest", "slate-router:latest"]
    );
}
