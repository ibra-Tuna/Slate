//! Compaction service integration against a mock Ollama (no real model needed).
mod common;

use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::http::{StatusCode, header};
use axum::response::Response;
use axum::routing::post;
use axum::{Json, Router};
use common::mock_ollama;
use serde_json::{Value, json};
use slate_lib::error::AppError;
use slate_lib::models::{AppSettings, CompactionEntry, CompactionRequest};
use slate_lib::services::compaction::{COMPACTION_SYSTEM_PROMPT, run_compaction};
use slate_lib::state::AppState;
use tokio_util::sync::CancellationToken;

fn state_for(base: &str) -> AppState {
    AppState::with_settings(&AppSettings {
        ollama_base_url: base.into(),
        context_length: 8192,
        ..AppSettings::default()
    })
}

fn entries(count: usize) -> Vec<CompactionEntry> {
    (0..count)
        .map(|i| CompactionEntry {
            message_id: format!("m{i}"),
            role: if i % 2 == 0 {
                "user".into()
            } else {
                "assistant".into()
            },
            content: format!(
                "turn {i}: keep src/App.tsx in mind and keep going with the release task {}",
                "detail ".repeat(20)
            ),
        })
        .collect()
}

async fn start(summary: &'static str) -> (common::MockOllama, Arc<Mutex<Vec<Value>>>) {
    let seen: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
    let recorded = seen.clone();
    let router = Router::new()
        .route(
            "/api/show",
            post(|| async {
                Json(json!({
                    "capabilities": ["completion", "thinking"],
                    "thinking": { "values": [false, true] },
                    "model_info": { "qwen.context_length": 8192 }
                }))
            }),
        )
        .route(
            "/api/chat",
            post(move |Json(body): Json<Value>| {
                let recorded = recorded.clone();
                async move {
                    recorded.lock().unwrap().push(body);
                    let line1 = json!({
                        "message": { "role": "assistant", "content": summary },
                        "done": false
                    });
                    let line2 = json!({
                        "message": { "role": "assistant", "content": "" },
                        "done": true,
                        "prompt_eval_count": 120,
                        "eval_count": 30,
                        "eval_duration": 1_000_000_000u64
                    });
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, "application/x-ndjson")
                        .body(Body::from(format!("{line1}\n{line2}\n")))
                        .unwrap()
                }
            }),
        );
    let server = mock_ollama(router).await;
    (server, seen)
}

#[tokio::test]
async fn compaction_summarizes_older_entries_and_sends_untrusted_transcript() {
    let (server, seen) = start("- Goals: ship the release.\n- File: src/App.tsx").await;
    let state = state_for(&server.base_url);
    let request = CompactionRequest {
        tab_id: "tab".into(),
        conversation_id: "conv".into(),
        model: "slate-unified".into(),
        context_length: 8192,
        source: "manual".into(),
        uses_tools: false,
        existing_summary: None,
        existing_through_message_id: None,
        entries: entries(10),
    };
    let result = run_compaction(&state, request, &CancellationToken::new())
        .await
        .expect("compaction succeeds");
    assert!(result.changed);
    assert_eq!(
        result.summary,
        "- Goals: ship the release.\n- File: src/App.tsx"
    );
    assert!(result.through_message_id.starts_with("m"));
    assert!(result.summarized_messages >= 2);
    assert!(result.kept_messages >= 1);
    assert!(result.summarized_messages + result.kept_messages >= 10);
    assert!(!result.summary_truncated);
    // Release the summarizer permit/queue before inspecting the recorded request.
    {
        let bodies = seen.lock().unwrap();
        assert_eq!(bodies.len(), 1);
        let body = &bodies[0];
        assert_eq!(body["messages"][0]["role"], "system");
        assert_eq!(body["messages"][0]["content"], COMPACTION_SYSTEM_PROMPT);
        assert_eq!(body["messages"][1]["role"], "user");
        let prompt = body["messages"][1]["content"].as_str().unwrap();
        assert!(prompt.contains("<conversation_to_compact>"));
        assert!(prompt.contains("src/App.tsx"));
        assert_eq!(body["options"]["num_ctx"], 8192);
        assert_eq!(body["think"], false);
        assert!(body.get("tools").is_none());
        assert_eq!(body["stream"], true);
    }
}

#[tokio::test]
async fn cancellation_is_reported_and_sends_nothing() {
    let (server, seen) = start("should not run").await;
    let state = state_for(&server.base_url);
    let cancel = CancellationToken::new();
    cancel.cancel();
    let request = CompactionRequest {
        tab_id: "tab".into(),
        conversation_id: "conv".into(),
        model: "slate-unified".into(),
        context_length: 8192,
        source: "auto".into(),
        uses_tools: false,
        existing_summary: None,
        existing_through_message_id: None,
        entries: entries(8),
    };
    let err = run_compaction(&state, request, &cancel).await.unwrap_err();
    assert!(matches!(err, AppError::StreamAborted(_)), "{err:?}");
    assert!(
        seen.lock().unwrap().is_empty(),
        "no model call after cancel"
    );
}

#[tokio::test]
async fn incremental_compaction_starts_after_the_existing_cutoff() {
    let (server, seen) = start("- Updated summary covering newer turns.").await;
    let state = state_for(&server.base_url);
    let all = entries(12);
    let request = CompactionRequest {
        tab_id: "tab".into(),
        conversation_id: "conv".into(),
        model: "slate-unified".into(),
        context_length: 8192,
        source: "auto".into(),
        uses_tools: false,
        existing_summary: Some("- Earlier goals and decisions.".into()),
        existing_through_message_id: Some(all[3].message_id.clone()),
        entries: all,
    };
    let result = run_compaction(&state, request, &CancellationToken::new())
        .await
        .expect("incremental compaction succeeds");
    assert!(result.changed);
    assert!(
        result.summarized_messages > 4,
        "cuts advance past the old cutoff"
    );
    let bodies = seen.lock().unwrap();
    let prompt = bodies[0]["messages"][1]["content"].as_str().unwrap();
    assert!(prompt.contains("Existing summary of earlier conversation"));
    assert!(prompt.contains("Earlier goals and decisions."));
    assert!(
        !prompt.contains("turn 0:"),
        "already covered entries are not re-summarized"
    );
    assert!(prompt.contains("turn 4:") || prompt.contains("turn 5:"));
}
