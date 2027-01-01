//! Tasks 1.6 / 2.4 / 1.7 backend: pull, delete, keep_alive, attachments in chat requests.
mod common;

use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use axum::http::{StatusCode, header};
use axum::response::Response;
use axum::routing::{delete, post};
use axum::{Json, Router};
use common::*;
use futures_util::stream;
use serde_json::{Value, json};
use slate_lib::error::AppError;
use slate_lib::models::{ApiMessage, AppSettings, ChatRequest, OllamaStreamChunk, PullProgress};
use slate_lib::services::attachments::AttachmentStore;
use slate_lib::services::http_egress::HttpEgress;
use slate_lib::services::ollama_bridge::stream_chat_turn;
use slate_lib::services::ollama_meta::OllamaMeta;
use slate_lib::state::AppState;
use tokio_util::sync::CancellationToken;

fn meta_for(base: &str) -> OllamaMeta {
    OllamaMeta::new(HttpEgress::new(base, false).unwrap())
}

fn ndjson(parts: Vec<&'static str>, delay_after_first: bool) -> Response {
    let s = stream::unfold((parts, 0usize), move |(parts, i)| async move {
        if i >= parts.len() {
            return None;
        }
        if i == 1 && delay_after_first {
            tokio::time::sleep(Duration::from_secs(30)).await;
        }
        let chunk = parts[i].as_bytes().to_vec();
        Some((Ok::<_, std::io::Error>(chunk), (parts, i + 1)))
    });
    Response::builder()
        .header(header::CONTENT_TYPE, "application/x-ndjson")
        .body(Body::from_stream(s))
        .unwrap()
}

#[tokio::test]
async fn pull_streams_progress_then_success() {
    let seen = Arc::new(Mutex::new(Vec::<Value>::new()));
    let s2 = seen.clone();
    let app = Router::new().route(
        "/api/pull",
        post(move |Json(b): Json<Value>| {
            let s2 = s2.clone();
            async move {
                s2.lock().unwrap().push(b);
                ndjson(
                    vec![
                        "{\"status\":\"pulling manifest\"}\n",
                        "{\"status\":\"downloading\",\"digest\":\"sha256:a\",\"completed\":10,\"total\":100}\n{\"status\":\"downloading\",\"completed\":100,\"total\":100}\n",
                        "{\"status\":\"success\"}\n",
                    ],
                    false,
                )
            }
        }),
    );
    let srv = mock_ollama(app).await;
    let mut got: Vec<PullProgress> = vec![];
    meta_for(&srv.base_url)
        .pull_model("qwen3:4b", &CancellationToken::new(), &mut |p| {
            got.push(p);
            Ok(())
        })
        .await
        .unwrap();
    assert_eq!(got.len(), 4);
    assert_eq!(got[1].completed, Some(10));
    assert_eq!(got[1].total, Some(100));
    assert_eq!(got[3].status, "success");
    assert_eq!(seen.lock().unwrap()[0]["model"], "qwen3:4b");
    assert_eq!(seen.lock().unwrap()[0]["stream"], true);
}

#[tokio::test]
async fn pull_error_frame_and_cancel() {
    let app = Router::new().route(
        "/api/pull",
        post(|Json(b): Json<Value>| async move {
            if b["model"] == "bad" {
                ndjson(
                    vec!["{\"error\":\"pull model manifest: file does not exist\"}\n"],
                    false,
                )
            } else {
                ndjson(
                    vec![
                        "{\"status\":\"downloading\",\"completed\":1,\"total\":9}\n",
                        "x",
                    ],
                    true,
                )
            }
        }),
    );
    let srv = mock_ollama(app).await;
    let meta = meta_for(&srv.base_url);

    let mut frames = vec![];
    let err = meta
        .pull_model("bad", &CancellationToken::new(), &mut |p| {
            frames.push(p);
            Ok(())
        })
        .await
        .unwrap_err();
    assert!(matches!(err, AppError::Http(_)));
    assert_eq!(frames[0].status, "error");
    assert!(
        frames[0]
            .error
            .as_deref()
            .unwrap()
            .contains("does not exist")
    );

    let cancel = CancellationToken::new();
    let c2 = cancel.clone();
    let mut n = 0;
    let err = meta
        .pull_model("slow", &cancel, &mut |_| {
            n += 1;
            c2.cancel();
            Ok(())
        })
        .await
        .unwrap_err();
    assert!(matches!(err, AppError::StreamAborted(_)));
    assert_eq!(n, 1);
}

#[tokio::test]
async fn delete_model_sends_delete_with_name() {
    let seen = Arc::new(Mutex::new(Vec::<Value>::new()));
    let s2 = seen.clone();
    let app = Router::new().route(
        "/api/delete",
        delete(move |Json(b): Json<Value>| {
            let s2 = s2.clone();
            async move {
                if b["model"] == "gone" {
                    return (
                        StatusCode::NOT_FOUND,
                        Json(json!({"error":"model 'gone' not found"})),
                    );
                }
                s2.lock().unwrap().push(b);
                (StatusCode::OK, Json(json!({})))
            }
        }),
    );
    let srv = mock_ollama(app).await;
    let meta = meta_for(&srv.base_url);
    meta.delete_model("old:1b").await.unwrap();
    assert_eq!(seen.lock().unwrap()[0]["model"], "old:1b");
    assert!(matches!(
        meta.delete_model("gone").await.unwrap_err(),
        AppError::ModelNotFound(_)
    ));
}

const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];

#[tokio::test]
async fn chat_encodes_attachment_images_and_sends_keep_alive() {
    let seen = Arc::new(Mutex::new(Vec::<Value>::new()));
    let s2 = seen.clone();
    let app = Router::new()
        .route(
            "/api/show",
            post(|| async {
                Json(json!({"capabilities":["completion","vision"],"model_info":{}}))
            }),
        )
        .route(
            "/api/chat",
            post(move |Json(b): Json<Value>| {
                let s2 = s2.clone();
                async move {
                    s2.lock().unwrap().push(b);
                    ndjson(
                        vec!["{\"message\":{\"content\":\"ok\"},\"done\":true,\"done_reason\":\"stop\"}\n"],
                        false,
                    )
                }
            }),
        );
    let srv = mock_ollama(app).await;
    let state = AppState::with_settings(&AppSettings {
        ollama_base_url: srv.base_url.clone(),
        ..AppSettings::default()
    });
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(AttachmentStore::new(dir.path()).unwrap());
    let meta = store.put("shot.png", None, PNG).unwrap();
    state.set_attachments(store);
    state.set_keep_alive("30m");

    let req = ChatRequest {
        tab_id: "t".into(),
        conversation_id: "c".into(),
        model: "vis".into(),
        messages: vec![ApiMessage {
            role: "user".into(),
            content: "what is this".into(),
            thinking: None,
            images: vec![meta.id.clone()],
            tool_calls: None,
            tool_name: None,
        }],
        context_length: 8192,
        think: None,
        cloud: None,
        compaction: None,
    };
    let mut chunks: Vec<OllamaStreamChunk> = vec![];
    stream_chat_turn(&state, &req, &CancellationToken::new(), &mut |c| {
        chunks.push(c);
        Ok(())
    })
    .await
    .unwrap();
    assert!(
        !chunks
            .iter()
            .any(|c| matches!(c, OllamaStreamChunk::Error(_))),
        "{chunks:?}"
    );
    let body = seen.lock().unwrap()[0].clone();
    use base64::Engine;
    let expect = base64::engine::general_purpose::STANDARD.encode(PNG);
    assert_eq!(body["messages"][1]["images"], json!([expect]));
    assert_eq!(body["keep_alive"], "30m");
}
