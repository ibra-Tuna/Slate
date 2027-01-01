//! Task 5.3: a cloud turn against a mock OpenAI-compatible provider (no real key, no network).
mod common;

use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::Response;
use axum::routing::post;
use axum::{Json, Router};
use common::*;
use futures_util::stream;
use serde_json::{Value, json};
use slate_lib::error::AppError;
use slate_lib::models::{
    ApiMessage, AppSettings, ChatRequest, CloudTarget, OllamaStreamChunk, ProviderKind,
};
use slate_lib::services::ollama_bridge::stream_chat_turn;
use slate_lib::services::secrets::{MemoryStore, Secrets};
use slate_lib::state::AppState;
use tokio_util::sync::CancellationToken;

fn state_for() -> AppState {
    AppState::with_settings(&AppSettings::default())
        .with_secrets(Secrets::with_store(Arc::new(MemoryStore::default())))
}

/// The test state talks to `base` only for the (unused) Ollama side; cloud traffic is loopback.
fn request(base_url: &str) -> ChatRequest {
    ChatRequest {
        tab_id: "tab".into(),
        conversation_id: "c".into(),
        model: "cloud:cp-test:test-model".into(),
        messages: vec![ApiMessage {
            role: "user".into(),
            content: "hi".into(),
            thinking: None,
            images: vec![],
            tool_calls: None,
            tool_name: None,
        }],
        context_length: 8192,
        think: None,
        cloud: Some(CloudTarget {
            provider_id: "cp-test".into(),
            kind: ProviderKind::Openai,
            base_url: base_url.to_string(),
            model: "test-model".into(),
            provider_max_context: None,
        }),
        compaction: None,
    }
}

#[derive(Clone, Default)]
struct Seen {
    headers: Arc<Mutex<Vec<HeaderMap>>>,
    bodies: Arc<Mutex<Vec<Value>>>,
}

/// `/v1/chat/completions` sends `parts` as separate SSE body chunks and records the request.
fn provider_router(parts: Vec<Vec<u8>>, seen: Seen) -> Router {
    Router::new().route(
        "/v1/chat/completions",
        post(move |State(seen): State<Seen>, headers: HeaderMap, Json(body): Json<Value>| async move {
            seen.headers.lock().unwrap().push(headers);
            seen.bodies.lock().unwrap().push(body);
            let s = stream::iter(parts.into_iter().map(Ok::<_, std::io::Error>));
            Response::builder()
                .header(header::CONTENT_TYPE, "text/event-stream")
                .body(Body::from_stream(s))
                .unwrap()
        }),
    )
    .with_state(seen)
}

async fn collect(
    state: &AppState,
    req: &ChatRequest,
) -> (Vec<OllamaStreamChunk>, Result<(), AppError>) {
    let cancel = CancellationToken::new();
    let mut got = Vec::new();
    let r = stream_chat_turn(state, req, &cancel, &mut |c| {
        got.push(c);
        Ok(())
    })
    .await;
    (got, r)
}

#[tokio::test]
async fn cloud_stream_uses_the_keychain_key_and_the_ollama_chunk_union() {
    let sse = concat!(
        "data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n",
        "data: {\"choices\":[{\"delta\":{\"content\":\"lo\"}}]}\n\n",
        "data: {\"usage\":{\"prompt_tokens\":3,\"completion_tokens\":2},\"choices\":[{\"delta\":{}}]}\n\n",
        "data: [DONE]\n\n",
    );
    // Seven-byte chunks cut frames (and the `data:` prefix) apart.
    let parts: Vec<Vec<u8>> = sse.as_bytes().chunks(7).map(<[u8]>::to_vec).collect();
    let seen = Seen::default();
    let srv = mock_ollama(provider_router(parts, seen.clone())).await;
    let state = state_for();
    state
        .secrets
        .set_for_host("cp-test", "sk-test-1234", &format!("{}/v1", srv.base_url))
        .unwrap();

    let base = format!("{}/v1", srv.base_url);
    let (got, r) = collect(&state, &request(&base)).await;
    r.unwrap();

    let text: String = got
        .iter()
        .filter_map(|c| match c {
            OllamaStreamChunk::TextDelta(t) => Some(t.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(text, "Hello");
    let OllamaStreamChunk::Done(u) = got.last().unwrap() else {
        panic!("{got:?}")
    };
    assert_eq!((u.prompt_eval_count, u.eval_count), (3, 2));

    let headers = seen.headers.lock().unwrap()[0].clone();
    assert_eq!(headers["authorization"], "Bearer sk-test-1234");
    let body = seen.bodies.lock().unwrap()[0].clone();
    assert_eq!(body["model"], "test-model");
    assert_eq!(body["stream"], true);
    assert_eq!(body["messages"][0]["role"], "system");
    assert_eq!(body["messages"][1]["content"], "hi");
}

#[tokio::test]
async fn a_rejected_key_becomes_a_secret_error_chunk() {
    let router = Router::new().route(
        "/v1/chat/completions",
        post(|| async {
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({"error": {"message": "invalid api key"}})),
            )
        }),
    );
    let srv = mock_ollama(router).await;
    let state = state_for();
    state
        .secrets
        .set_for_host("cp-test", "sk-wrong", &format!("{}/v1", srv.base_url))
        .unwrap();

    let base = format!("{}/v1", srv.base_url);
    let (got, r) = collect(&state, &request(&base)).await;
    r.unwrap();
    let OllamaStreamChunk::Error(view) = &got[0] else {
        panic!("{got:?}")
    };
    assert_eq!(view.kind, "Secret");
    assert!(!view.message.contains("sk-wrong"));
}

#[tokio::test]
async fn a_missing_key_fails_before_any_request() {
    let state = state_for();
    // A non-loopback provider needs a stored key; the error must arrive before any request.
    let (got, r) = collect(&state, &request("https://example.invalid/v1")).await;
    r.unwrap();
    let OllamaStreamChunk::Error(view) = &got[0] else {
        panic!("{got:?}")
    };
    assert_eq!(view.kind, "Secret");
}
