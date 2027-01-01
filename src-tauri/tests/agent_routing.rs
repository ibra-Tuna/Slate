//! Session 6: model roles, deterministic local router pre-step, directed tool-call fallback,
//! approval coherence and cancellation for agent runs (scripted mock Ollama, no real model).
mod common;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use common::*;
use serde_json::{Value, json};
use slate_lib::models::*;
use slate_lib::services::agent::prompt::SYSTEM_PROMPT;
use slate_lib::services::agent::run::{AgentDeps, run_agent};
use slate_lib::services::snapshots::SnapshotStore;
use slate_lib::services::workspace::Sandbox;
use slate_lib::state::AppState;

fn text_step(text: &str, tokens: u32) -> Vec<Value> {
    vec![
        json!({"message":{"role":"assistant","content":text},"done":false}),
        json!({"message":{"role":"assistant","content":""},"done":true,"prompt_eval_count":tokens,"eval_count":2}),
    ]
}

fn call_step(name: &str, args: Value, tokens: u32) -> Vec<Value> {
    vec![json!({
        "message":{"role":"assistant","content":"","tool_calls":[{"function":{"name":name,"arguments":args}}]},
        "done":true,"prompt_eval_count":tokens,"eval_count":1
    })]
}

fn cap_entry(caps: &[&str]) -> Value {
    json!({"capabilities": caps, "model_info": {"general.architecture": "test", "test.context_length": 8192}})
}

struct MockSpec {
    /// model id -> capabilities returned by /api/show and listed in /api/tags
    models: Vec<(&'static str, Vec<&'static str>)>,
    /// model id -> scripted /api/chat steps (last repeats)
    scripts: HashMap<String, Vec<Vec<Value>>>,
    /// `/api/ps` entries (name, size, size_vram); all listed models default to full GPU
    ps: Option<Vec<(String, u64, u64)>>,
}

struct Mock {
    _srv: MockOllama,
    base: String,
    chats: Arc<Mutex<Vec<Value>>>,
}

async fn mock(spec: MockSpec) -> Mock {
    let chats = Arc::new(Mutex::new(Vec::new()));
    let chats_route = chats.clone();
    let show_models = spec.models.clone();
    let scripts = Arc::new(spec.scripts);
    let calls: Arc<Mutex<HashMap<String, usize>>> = Arc::new(Mutex::new(HashMap::new()));
    let calls_route = calls.clone();

    let tags = json!({
        "models": spec.models.iter().map(|(name, _)| json!({
            "name": name, "model": name, "digest": format!("digest-{name}"),
            "modified_at": "2026-12-23T00:00:00Z", "size": 1000,
            "details": {"family": "test", "parameter_size": "4B"}
        })).collect::<Vec<_>>()
    });
    let ps = {
        let entries = spec.ps.unwrap_or_else(|| {
            spec.models
                .iter()
                .map(|(name, _)| (name.to_string(), 100u64, 100u64))
                .collect()
        });
        json!({
            "models": entries.iter().map(|(name, size, vram)| json!({
                "name": name, "model": name, "size": size, "size_vram": vram,
                "context_length": 8192, "expires_at": "2026-12-23T12:00:00Z"
            })).collect::<Vec<_>>()
        })
    };

    let app = Router::new()
        .route(
            "/api/tags",
            get(move || {
                let tags = tags.clone();
                async move { Json(tags) }
            }),
        )
        .route(
            "/api/show",
            post(move |Json(body): Json<Value>| {
                let models = show_models.clone();
                async move {
                    let want = body["model"].as_str().unwrap_or("");
                    let canonical = |s: &str| s.strip_suffix(":latest").unwrap_or(s).to_string();
                    match models
                        .iter()
                        .find(|(name, _)| canonical(name) == canonical(want))
                    {
                        Some((name, caps)) => (
                            StatusCode::OK,
                            Json({
                                let mut entry = cap_entry(caps);
                                entry["model"] = json!(name);
                                entry
                            }),
                        )
                            .into_response(),
                        None => (
                            StatusCode::NOT_FOUND,
                            Json(json!({"error": format!("model '{want}' not found")})),
                        )
                            .into_response(),
                    }
                }
            }),
        )
        .route(
            "/api/ps",
            get(move || {
                let ps = ps.clone();
                async move { Json(ps) }
            }),
        )
        .route(
            "/api/chat",
            post(move |Json(body): Json<Value>| {
                let (chats, scripts, calls) =
                    (chats_route.clone(), scripts.clone(), calls_route.clone());
                async move {
                    let model = body["model"].as_str().unwrap_or("").to_string();
                    let step = {
                        let mut c = calls.lock().unwrap();
                        let idx = c.entry(model.clone()).or_insert(0);
                        let n = *idx;
                        *idx += 1;
                        let steps = scripts
                            .get(&model)
                            .cloned()
                            .unwrap_or_else(|| vec![text_step("ok", 10)]);
                        steps[n.min(steps.len() - 1)].clone()
                    };
                    chats.lock().unwrap().push(body);
                    let lines: Vec<Result<Vec<u8>, std::io::Error>> = step
                        .iter()
                        .map(|line| Ok(format!("{line}\n").into_bytes()))
                        .collect();
                    let s = futures_util::stream::iter(lines);
                    Response::builder()
                        .header(header::CONTENT_TYPE, "application/x-ndjson")
                        .body(Body::from_stream(s))
                        .unwrap()
                }
            }),
        );
    let srv = mock_ollama(app).await;
    Mock {
        base: srv.base_url.clone(),
        _srv: srv,
        chats,
    }
}

struct Env {
    state: Arc<AppState>,
    dir: tempfile::TempDir,
    snaps: Arc<SnapshotStore>,
    settings: AppSettings,
}

fn env(base: &str, tweak: impl FnOnce(&mut AppSettings)) -> Env {
    let mut settings = AppSettings {
        ollama_base_url: base.into(),
        ..AppSettings::default()
    };
    tweak(&mut settings);
    let dir = tempfile::tempdir().unwrap();
    let snaps = Arc::new(SnapshotStore::new(dir.path().join(".snaps-outside")));
    Env {
        state: Arc::new(AppState::with_settings(&settings)),
        dir,
        snaps,
        settings,
    }
}

fn request(text: &str) -> AgentRunRequest {
    AgentRunRequest {
        tab_id: "tab".into(),
        conversation_id: "conv".into(),
        model: "slate-chat".into(),
        user_message: ApiMessage {
            role: "user".into(),
            content: text.into(),
            thinking: None,
            images: vec![],
            tool_calls: None,
            tool_name: None,
        },
        history: vec![],
        mentions: vec![],
        think: None,
        plan_mode: false,
        compaction: None,
    }
}

async fn run(
    e: &Env,
    req: AgentRunRequest,
    run_id: &str,
    mut on_event: impl FnMut(&AgentEvent) + Send,
) -> Vec<AgentEvent> {
    let root = dunce::canonicalize(e.dir.path()).unwrap();
    let token = e.state.begin(run_id);
    let deps = AgentDeps {
        state: &e.state,
        sandbox: Sandbox::new(root.clone(), false, vec![]),
        snaps: e.snaps.clone(),
        settings: e.settings.clone(),
        run_id: run_id.into(),
        cancel: token,
        git: None,
        workspace_root: Some(root),
    };
    let mut events = Vec::new();
    run_agent(&deps, req, &mut |ev| {
        on_event(&ev);
        events.push(ev);
        Ok(())
    })
    .await;
    events
}

fn finished(events: &[AgentEvent]) -> MessageStatus {
    match events.last() {
        Some(AgentEvent::Finished { status, .. }) => *status,
        other => panic!("run must end with Finished, got {other:?}"),
    }
}

fn route_of(events: &[AgentEvent]) -> RouteInfo {
    events
        .iter()
        .find_map(|e| match e {
            AgentEvent::Route(info) => Some(info.clone()),
            _ => None,
        })
        .expect("route event")
}

fn scripts(pairs: Vec<(&str, Vec<Vec<Value>>)>) -> HashMap<String, Vec<Vec<Value>>> {
    pairs.into_iter().map(|(k, v)| (k.to_string(), v)).collect()
}

#[tokio::test]
async fn router_model_selects_route_flags_and_is_temp_zero_schema_constrained() {
    let m = mock(MockSpec {
        models: vec![
            ("slate-chat", vec!["completion", "tools", "thinking"]),
            ("slate-router", vec!["completion"]),
        ],
        scripts: scripts(vec![
            (
                "slate-router",
                vec![text_step(
                    r#"{"route":"chat","tools":false,"thinking":"off","executor":"chat"}"#,
                    3,
                )],
            ),
            ("slate-chat", vec![text_step("Hello from chat.", 20)]),
        ]),
        ps: None,
    })
    .await;
    let e = env(&m.base, |_| {});
    let ev = run(&e, request("hello there"), "r-router", |_| {}).await;
    assert_eq!(finished(&ev), MessageStatus::Complete);
    let route = route_of(&ev);
    assert_eq!(route.route, RouteKind::Chat);
    assert_eq!(route.source, "router");
    assert_eq!(route.mode, ModelSelectionMode::Auto);
    assert_eq!(route.router_model.as_deref(), Some("slate-router"));
    assert_eq!(route.executor, "slate-chat");
    assert_eq!(route.tool_mode, ToolCallingMode::Disabled);
    assert!(!route.tools);
    assert_eq!(route.thinking, "off");

    let chats = m.chats.lock().unwrap();
    assert_eq!(chats.len(), 2, "router call then executor call");
    let router = &chats[0];
    assert_eq!(router["model"], "slate-router");
    assert!(router.get("tools").is_none());
    assert_eq!(router["options"]["temperature"], json!(0.0));
    assert_eq!(router["format"]["type"], "object");
    assert!(
        router["messages"][0]["content"]
            .as_str()
            .unwrap()
            .contains("local router")
    );
    let executor = &chats[1];
    assert_eq!(executor["model"], "slate-chat");
    assert!(
        executor.get("tools").is_none(),
        "router disabled tools for chat"
    );
    assert_eq!(executor["messages"][0]["content"], SYSTEM_PROMPT);
    assert!(
        executor["messages"][1]["content"]
            .as_str()
            .unwrap()
            .contains("hello there")
    );
}

#[tokio::test]
async fn router_code_edit_still_requires_approval_before_writing() {
    let m = mock(MockSpec {
        models: vec![
            ("slate-chat", vec!["completion", "tools", "thinking"]),
            ("slate-router", vec!["completion"]),
        ],
        scripts: scripts(vec![
            (
                "slate-router",
                vec![text_step(
                    r#"{"route":"code_edit","tools":true,"thinking":"default","executor":"chat"}"#,
                    3,
                )],
            ),
            (
                "slate-chat",
                vec![
                    call_step("write_file", json!({"path":"n.txt","content":"hi"}), 10),
                    text_step("done", 20),
                ],
            ),
        ]),
        ps: None,
    })
    .await;
    let e = env(&m.base, |_| {});
    let state = e.state.clone();
    let mut asked = false;
    let ev = run(&e, request("write n.txt"), "r-router-approval", |ev| {
        if let AgentEvent::ApprovalRequired { call_id, .. } = ev {
            asked = true;
            // Deny: the router saying tools=true never grants permission.
            let _ = state
                .approvals
                .resolve("r-router-approval", call_id, ApprovalDecision::Deny);
        }
    })
    .await;
    assert!(
        asked,
        "write_file must ask even when router chose tools=true"
    );
    assert!(
        !e.dir.path().join("n.txt").exists(),
        "denied write must not touch disk"
    );
    let route = route_of(&ev);
    assert_eq!(route.route, RouteKind::CodeEdit);
    assert_eq!(route.source, "router");
    assert_eq!(route.tool_mode, ToolCallingMode::Native);
    assert!(route.tools);
    assert_eq!(finished(&ev), MessageStatus::Complete);
}

#[tokio::test]
async fn router_model_obeys_gpu_policy_and_falls_back_without_running_on_cpu() {
    let m = mock(MockSpec {
        models: vec![
            ("slate-chat", vec!["completion", "tools", "thinking"]),
            ("slate-router", vec!["completion"]),
        ],
        scripts: scripts(vec![
            (
                "slate-router",
                vec![text_step(
                    r#"{"route":"chat","tools":false,"thinking":"off","executor":"chat"}"#,
                    3,
                )],
            ),
            ("slate-chat", vec![text_step("ok", 20)]),
        ]),
        // Router is loaded CPU-only -> preflight must block it.
        ps: Some(vec![
            ("slate-chat".into(), 100, 100),
            ("slate-router".into(), 100, 0),
        ]),
    })
    .await;
    let e = env(&m.base, |_| {});
    let ev = run(&e, request("hello there"), "r-router-gpu", |_| {}).await;
    assert_eq!(finished(&ev), MessageStatus::Complete);
    let route = route_of(&ev);
    assert_eq!(route.source, "heuristic");
    assert_eq!(route.router_model, None, "blocked router never answered");
    assert_eq!(route.route, RouteKind::Chat);
    let chats = m.chats.lock().unwrap();
    assert!(
        chats.iter().all(|c| c["model"] != "slate-router"),
        "CPU-only router must not receive a chat request: {chats:?}"
    );
    assert_eq!(chats.len(), 1);
    assert_eq!(chats[0]["model"], "slate-chat");
}

#[tokio::test]
async fn router_executor_role_selects_assigned_tool_executor() {
    let m = mock(MockSpec {
        models: vec![
            ("slate-chat", vec!["completion", "tools"]),
            ("slate-tool", vec!["completion", "tools"]),
            ("slate-router", vec!["completion"]),
        ],
        scripts: scripts(vec![
            (
                "slate-router",
                vec![text_step(
                    r#"{"route":"tool","tools":true,"thinking":"default","executor":"tool"}"#,
                    3,
                )],
            ),
            ("slate-tool", vec![text_step("tool executor answered", 20)]),
            ("slate-chat", vec![text_step("wrong executor", 20)]),
        ]),
        ps: None,
    })
    .await;
    let e = env(&m.base, |s| {
        s.model_roles = Some(ModelRoles {
            mode: ModelSelectionMode::Manual,
            chat: Some("slate-chat".into()),
            tool: Some("slate-tool".into()),
            router: Some("slate-router".into()),
            vision: None,
            embeddings: None,
        });
    });
    let ev = run(&e, request("read a file"), "r-executor", |_| {}).await;
    assert_eq!(finished(&ev), MessageStatus::Complete);
    let route = route_of(&ev);
    assert_eq!(route.mode, ModelSelectionMode::Manual);
    assert_eq!(route.source, "router");
    assert_eq!(route.executor, "slate-tool");
    assert_eq!(route.tool_mode, ToolCallingMode::Native);
    let chats = m.chats.lock().unwrap();
    assert_eq!(chats.len(), 2, "{chats:?}");
    assert_eq!(chats[0]["model"], "slate-router");
    assert_eq!(chats[1]["model"], "slate-tool");
    assert_eq!(chats[1]["messages"][0]["content"], SYSTEM_PROMPT);
}

#[tokio::test]
async fn directed_tool_fallback_calls_tool_model_executes_and_feeds_result_to_chat() {
    let m = mock(MockSpec {
        models: vec![
            ("slate-chat", vec!["completion"]),
            ("slate-tool", vec!["completion", "tools"]),
        ],
        scripts: scripts(vec![
            (
                "slate-tool",
                vec![
                    text_step(
                        r#"{"action":"call","name":"read_file","arguments":{"path":"a.ts"}}"#,
                        3,
                    ),
                    text_step(r#"{"action":"none"}"#, 3),
                ],
            ),
            (
                "slate-chat",
                vec![text_step("The file says let a = 1.", 20)],
            ),
        ]),
        ps: None,
    })
    .await;
    let e = env(&m.base, |_| {});
    std::fs::write(e.dir.path().join("a.ts"), "let a = 1;\n").unwrap();
    let ev = run(&e, request("read a file a.ts"), "r-directed", |_| {}).await;
    assert_eq!(finished(&ev), MessageStatus::Complete);
    let route = route_of(&ev);
    assert_eq!(route.route, RouteKind::Tool);
    assert_eq!(route.tool_mode, ToolCallingMode::Directed);
    assert_eq!(route.tool_model.as_deref(), Some("slate-tool"));
    assert_eq!(route.executor, "slate-chat");
    assert!(ev.iter().any(|x| matches!(x, AgentEvent::ToolResult { output, is_error: false, .. } if output.contains("let a = 1;"))));

    let chats = m.chats.lock().unwrap();
    // 2 tool-caller turns + 1 chat executor turn (no router model configured -> heuristic).
    assert_eq!(chats.len(), 3, "{chats:?}");
    assert_eq!(chats[0]["model"], "slate-tool");
    assert_eq!(chats[0]["options"]["temperature"], json!(0.0));
    assert_eq!(
        chats[0]["format"]["properties"]["action"]["enum"],
        json!(["none", "call"])
    );
    assert!(chats[0].get("tools").is_none());
    assert_eq!(chats[1]["model"], "slate-tool");
    assert_eq!(chats[2]["model"], "slate-chat");
    assert!(
        chats[2].get("tools").is_none(),
        "executor does not advertise tools"
    );
    let msgs = chats[2]["messages"].as_array().unwrap();
    let tool_msg = msgs
        .iter()
        .find(|m| m["role"] == "tool")
        .expect("tool result fed back");
    assert_eq!(tool_msg["tool_name"], "read_file");
    assert!(tool_msg["content"].as_str().unwrap().contains("let a = 1;"));
    assert!(
        tool_msg["content"]
            .as_str()
            .unwrap()
            .contains("<tool_output")
    );
}

#[tokio::test]
async fn directed_tool_call_keeps_approval_gate_for_edits_and_shell() {
    for (decision, want_written) in [
        (ApprovalDecision::AllowOnce, true),
        (ApprovalDecision::Deny, false),
    ] {
        let m = mock(MockSpec {
            models: vec![
                ("slate-chat", vec!["completion"]),
                ("slate-tool", vec!["completion"]),
            ],
            scripts: scripts(vec![
                (
                    "slate-tool",
                    vec![
                        text_step(
                            r#"{"action":"call","name":"write_file","arguments":{"path":"n.txt","content":"hi"}}"#,
                            3,
                        ),
                        text_step(r#"{"action":"none"}"#, 3),
                    ],
                ),
                ("slate-chat", vec![text_step("finished", 20)]),
            ]),
            ps: None,
        })
        .await;
        let e = env(&m.base, |s| {
            s.model_roles = Some(ModelRoles {
                mode: ModelSelectionMode::Manual,
                chat: Some("slate-chat".into()),
                tool: Some("slate-tool".into()),
                router: None,
                vision: None,
                embeddings: None,
            });
        });
        let state = e.state.clone();
        let mut asked = false;
        let run_id = format!("r-directed-{decision:?}");
        let ev = run(&e, request("write file n.txt"), &run_id, |ev| {
            if let AgentEvent::ApprovalRequired { call_id, .. } = ev {
                asked = true;
                let _ = state.approvals.resolve(&run_id, call_id, decision);
            }
        })
        .await;
        assert!(asked, "directed edit must ask for approval");
        assert_eq!(e.dir.path().join("n.txt").exists(), want_written);
        if !want_written {
            assert!(ev.iter().any(|x| matches!(x, AgentEvent::ToolResult { is_error: true, output, .. } if output.contains("denied"))));
        }
        assert_eq!(finished(&ev), MessageStatus::Complete);
        let route = route_of(&ev);
        assert_eq!(route.mode, ModelSelectionMode::Manual);
        assert_eq!(route.tool_mode, ToolCallingMode::Directed);
    }
}

#[tokio::test]
async fn cancel_during_pending_approval_finishes_stopped_and_clears_approvals() {
    let m = mock(MockSpec {
        models: vec![("slate-chat", vec!["completion", "tools"])],
        scripts: scripts(vec![(
            "slate-chat",
            vec![
                call_step("write_file", json!({"path":"n.txt","content":"hi"}), 10),
                text_step("never", 20),
            ],
        )]),
        ps: None,
    })
    .await;
    let e = env(&m.base, |_| {});
    let state = e.state.clone();
    let ev = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        run(&e, request("write file n.txt"), "r-cancel", move |ev| {
            if matches!(ev, AgentEvent::ApprovalRequired { .. }) {
                state.cancel("r-cancel");
            }
        }),
    )
    .await
    .expect("cancel must end approval wait promptly");
    assert_eq!(finished(&ev), MessageStatus::Stopped);
    assert!(!e.dir.path().join("n.txt").exists());
    assert_eq!(e.state.approvals.pending_count(), 0);
}
