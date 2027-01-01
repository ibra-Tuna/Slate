//! Tasks 3.1 / 3.2: the agent loop against a scripted mock Ollama (no real model).
mod common;

use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use axum::http::header;
use axum::response::Response;
use axum::routing::post;
use axum::{Json, Router};
use common::*;
use serde_json::{Value, json};
use slate_lib::models::*;
use slate_lib::services::agent::prompt::{TOOLS_JSON, builtin_tool_names};
use slate_lib::services::agent::run::{AgentDeps, run_agent};
use slate_lib::services::snapshots::SnapshotStore;
use slate_lib::services::workspace::Sandbox;
use slate_lib::state::AppState;

type Script = Vec<Vec<Value>>;

/// One NDJSON line per element of a step; the last carries `done`.
fn call_step(name: &str, args: Value, tokens: u32) -> Vec<Value> {
    vec![
        json!({"message":{"role":"assistant","content":"","tool_calls":[{"function":{"name":name,"arguments":args}}]},
        "done":true,"prompt_eval_count":tokens,"eval_count":1}),
    ]
}

fn text_step(text: &str, tokens: u32) -> Vec<Value> {
    vec![
        json!({"message":{"role":"assistant","content":text},"done":false}),
        json!({"message":{"role":"assistant","content":""},"done":true,"prompt_eval_count":tokens,"eval_count":2}),
    ]
}

struct Mock {
    _srv: MockOllama,
    base: String,
    bodies: Arc<Mutex<Vec<Value>>>,
}

/// Replays `script[n]` for the n-th chat request (the last step repeats). `slow` stalls the
/// stream after the first line so a test can abort mid-stream.
async fn mock(script: Script, slow: bool) -> Mock {
    let bodies = Arc::new(Mutex::new(Vec::new()));
    let b2 = bodies.clone();
    let script = Arc::new(script);
    let app = Router::new()
        .route(
            "/api/show",
            post(|| async {
                Json(json!({"capabilities":["completion","tools"],"model_info":{"x.context_length":32768}}))
            }),
        )
        .route(
            "/api/chat",
            post(move |Json(body): Json<Value>| {
                let (bodies, script) = (b2.clone(), script.clone());
                async move {
                    let n = {
                        let mut g = bodies.lock().unwrap();
                        g.push(body);
                        g.len() - 1
                    };
                    let step = script[n.min(script.len() - 1)].clone();
                    let s = futures_util::stream::unfold((step, 0usize), move |(step, i)| async move {
                        if i >= step.len() {
                            if slow {
                                tokio::time::sleep(Duration::from_secs(30)).await;
                            }
                            return None;
                        }
                        let line = format!("{}\n", step[i]);
                        if slow && i == 1 {
                            tokio::time::sleep(Duration::from_secs(30)).await;
                        }
                        Some((Ok::<_, std::io::Error>(line.into_bytes()), (step, i + 1)))
                    });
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
        bodies,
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

fn request(mentions: &[&str]) -> AgentRunRequest {
    AgentRunRequest {
        tab_id: "tab".into(),
        conversation_id: "conv".into(),
        model: "m".into(),
        user_message: ApiMessage {
            role: "user".into(),
            content: "go".into(),
            thinking: None,
            images: vec![],
            tool_calls: None,
            tool_name: None,
        },
        history: vec![],
        mentions: mentions.iter().map(|s| s.to_string()).collect(),
        think: None,
        plan_mode: false,
        compaction: None,
    }
}

/// Runs the agent to the end, calling `on_event` for each event (it may resolve approvals).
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

fn finished(events: &[AgentEvent]) -> (MessageStatus, Option<TokenUsage>) {
    match events.last() {
        Some(AgentEvent::Finished { status, usage }) => (*status, usage.clone()),
        other => panic!("run must end with Finished, got {other:?}"),
    }
}

fn tool_statuses(events: &[AgentEvent]) -> Vec<(String, ToolCallStatus)> {
    events
        .iter()
        .filter_map(|e| match e {
            AgentEvent::ToolCall {
                call_id, status, ..
            } => Some((call_id.clone(), *status)),
            _ => None,
        })
        .collect()
}

#[test]
fn tools_json_is_byte_stable_and_names_exact() {
    let names: Vec<&str> = serde_json::from_str::<Vec<Value>>(TOOLS_JSON)
        .unwrap()
        .iter()
        .map(|t| t["function"]["name"].as_str().unwrap())
        .collect::<Vec<_>>()
        .into_iter()
        .map(|s| &*Box::leak(s.to_string().into_boxed_str()))
        .collect();
    let mut want = vec![
        "read_file",
        "write_file",
        "edit_file",
        "list_directory",
        "grep_search",
        "run_terminal_command",
        "create_folder",
        "open_app",
        "open_path",
        "run_shell",
    ];
    let mut got = names.clone();
    want.sort();
    got.sort();
    assert_eq!(got, want);
    let mut b = builtin_tool_names();
    b.sort();
    assert_eq!(b, want);
    // Hash pin: any edit to the frozen prefix must be deliberate.
    assert!(TOOLS_JSON.starts_with("[\n{\"type\":\"function\""));
}

#[tokio::test]
async fn reads_a_file_then_answers_with_stable_prefix_and_last_usage() {
    let m = mock(
        vec![
            call_step("read_file", json!({"path":"a.ts"}), 100),
            text_step("done", 250),
        ],
        false,
    )
    .await;
    let e = env(&m.base, |_| {});
    std::fs::write(e.dir.path().join("a.ts"), "let a = 1;\n").unwrap();
    let ev = run(&e, request(&[]), "r1", |_| {}).await;
    let (status, usage) = finished(&ev);
    assert_eq!(status, MessageStatus::Complete);
    assert_eq!(
        usage.unwrap().prompt_eval_count,
        250,
        "latest usage, not a sum"
    );
    assert!(ev.iter().any(|x| matches!(x, AgentEvent::ToolResult { output, is_error: false, .. } if output.contains("let a = 1;"))));
    let st = tool_statuses(&ev);
    assert!(st.iter().any(|(_, s)| *s == ToolCallStatus::Completed));
    let bodies = m.bodies.lock().unwrap();
    assert_eq!(bodies.len(), 2);
    assert_eq!(bodies[0]["tools"], bodies[1]["tools"]);
    assert_eq!(
        bodies[0]["messages"][0], bodies[1]["messages"][0],
        "system prompt identical"
    );
    let tool_msg = &bodies[1]["messages"][3];
    assert_eq!(tool_msg["role"], "tool");
    assert_eq!(tool_msg["tool_name"], "read_file");
    assert!(
        tool_msg["content"]
            .as_str()
            .unwrap()
            .starts_with("<tool_output tool=\"read_file\" untrusted>")
    );
}

#[tokio::test]
async fn step_limit_stops_without_a_26th_call() {
    let script: Script = (0..30)
        .map(|i| call_step("read_file", json!({"path": format!("f{i}.txt")}), 10))
        .collect();
    let m = mock(script, false).await;
    let e = env(&m.base, |_| {});
    let ev = run(&e, request(&[]), "r2", |_| {}).await;
    assert!(
        ev.iter()
            .any(|x| matches!(x, AgentEvent::StepLimitExceeded { steps: 25 }))
    );
    let executed = ev
        .iter()
        .filter(|x| matches!(x, AgentEvent::ToolResult { .. }))
        .count();
    assert_eq!(executed, 25);
    assert_eq!(
        m.bodies.lock().unwrap().len(),
        26,
        "26th model call is the one refused"
    );
    assert_eq!(finished(&ev).0, MessageStatus::Stopped);
}

#[tokio::test]
async fn identical_call_three_times_is_a_loop() {
    let m = mock(
        vec![call_step("read_file", json!({"path":"a.ts"}), 10)],
        false,
    )
    .await;
    let e = env(&m.base, |_| {});
    std::fs::write(e.dir.path().join("a.ts"), "x").unwrap();
    let ev = run(&e, request(&[]), "r3", |_| {}).await;
    assert!(
        ev.iter()
            .any(|x| matches!(x, AgentEvent::ToolLoopDetected { name } if name == "read_file"))
    );
    let results = ev
        .iter()
        .filter(|x| matches!(x, AgentEvent::ToolResult { .. }))
        .count();
    assert_eq!(results, 2);
}

#[tokio::test]
async fn malformed_json_is_repaired_every_time_and_three_hopeless_failures_end_the_run() {
    // AI-4: two damaged but repairable calls in one run both execute.
    let m = mock(
        vec![
            call_step("read_file", json!("{\"path\":\"a.ts\",}"), 10),
            call_step("read_file", json!("{\"path\":\"b.ts\",}"), 10),
            text_step("done", 20),
        ],
        false,
    )
    .await;
    let e = env(&m.base, |_| {});
    std::fs::write(e.dir.path().join("a.ts"), "alpha").unwrap();
    std::fs::write(e.dir.path().join("b.ts"), "beta").unwrap();
    let ev = run(&e, request(&[]), "r4-ok", |_| {}).await;
    assert_eq!(finished(&ev).0, MessageStatus::Complete);
    assert!(ev.iter().any(|x| matches!(x, AgentEvent::ToolResult { output, is_error: false, .. } if output.contains("alpha"))));
    assert!(ev.iter().any(|x| matches!(x, AgentEvent::ToolResult { output, is_error: false, .. } if output.contains("beta"))));

    // Three hopeless malformed calls in a row end the run, returning errors to the model first.
    let m = mock(
        vec![call_step("read_file", json!("not json at all"), 10)],
        false,
    )
    .await;
    let e = env(&m.base, |_| {});
    let ev = run(&e, request(&[]), "r4-bad", |_| {}).await;
    let invalid_results = ev
        .iter()
        .filter(|x| matches!(x, AgentEvent::ToolResult { output, is_error: true, .. } if output.contains("not valid JSON")))
        .count();
    assert_eq!(invalid_results, 3);
    assert!(ev.iter().any(|x| matches!(x, AgentEvent::Stream(OllamaStreamChunk::Error(v)) if v.kind == "JsonRepairFailed")));
    assert_eq!(finished(&ev).0, MessageStatus::Error);
}

#[tokio::test]
async fn plan_mode_refuses_edits_without_an_approval_card() {
    let m = mock(
        vec![
            call_step("write_file", json!({"path":"plan.txt","content":"no"}), 10),
            text_step("Here is the plan.", 20),
        ],
        false,
    )
    .await;
    let e = env(&m.base, |_| {});
    let mut req = request(&[]);
    req.plan_mode = true;
    let ev = run(&e, req, "r-plan", |ev| {
        assert!(
            !matches!(ev, AgentEvent::ApprovalRequired { .. }),
            "plan mode must refuse edits before asking for approval"
        );
    })
    .await;
    assert!(!e.dir.path().join("plan.txt").exists());
    assert!(ev.iter().any(|x| match x {
        AgentEvent::ToolResult {
            output,
            is_error: true,
            ..
        } => output.contains("Plan mode is read-only"),
        _ => false,
    }));
    assert_eq!(finished(&ev).0, MessageStatus::Complete);
}

#[tokio::test]
async fn edit_asks_then_runs_after_allow_once_and_denial_is_reported() {
    for (decision, want) in [
        (ApprovalDecision::AllowOnce, ToolCallStatus::Completed),
        (ApprovalDecision::Deny, ToolCallStatus::Denied),
    ] {
        let m = mock(
            vec![
                call_step("write_file", json!({"path":"n.txt","content":"hi"}), 10),
                text_step("ok", 20),
            ],
            false,
        )
        .await;
        let e = env(&m.base, |_| {});
        let state = e.state.clone();
        let ev = run(&e, request(&[]), "r5", move |ev| {
            if let AgentEvent::ApprovalRequired {
                call_id, tainted, ..
            } = ev
            {
                assert!(!tainted);
                state.approvals.resolve("r5", call_id, decision).unwrap();
            }
        })
        .await;
        assert!(
            tool_statuses(&ev).iter().any(|(_, s)| *s == want),
            "{want:?}"
        );
        let written = e.dir.path().join("n.txt").exists();
        assert_eq!(written, decision == ApprovalDecision::AllowOnce);
        assert_eq!(
            ev.iter().any(|x| matches!(x, AgentEvent::FileChanged(_))),
            written
        );
        if !written {
            let bodies = m.bodies.lock().unwrap();
            assert!(
                bodies[1]["messages"][3]["content"]
                    .as_str()
                    .unwrap()
                    .contains("denied")
            );
        }
    }
}

#[tokio::test]
async fn sensitive_file_always_asks_even_with_auto_reads() {
    let m = mock(
        vec![
            call_step("read_file", json!({"path":".env"}), 10),
            text_step("ok", 20),
        ],
        false,
    )
    .await;
    let e = env(&m.base, |_| {});
    std::fs::write(e.dir.path().join(".env"), "K=1").unwrap();
    let state = e.state.clone();
    let mut asked = false;
    let ev = run(&e, request(&[]), "r6", |ev| {
        if let AgentEvent::ApprovalRequired { call_id, .. } = ev {
            asked = true;
            state
                .approvals
                .resolve("r6", call_id, ApprovalDecision::Deny)
                .unwrap();
        }
    })
    .await;
    assert!(asked);
    assert_eq!(finished(&ev).0, MessageStatus::Complete);
}

#[tokio::test]
async fn taint_forces_ask_for_unmentioned_auto_edit() {
    let m = mock(
        vec![
            call_step("read_file", json!({"path":"a.ts"}), 10),
            call_step("write_file", json!({"path":"b.ts","content":"y"}), 10),
            text_step("ok", 20),
        ],
        false,
    )
    .await;
    let e = env(&m.base, |s| s.auto_approve_edits = true);
    std::fs::write(e.dir.path().join("a.ts"), "x").unwrap();
    let state = e.state.clone();
    let mut tainted_ask = false;
    let ev = run(&e, request(&[]), "r7", |ev| {
        if let AgentEvent::ApprovalRequired {
            call_id, tainted, ..
        } = ev
        {
            tainted_ask = *tainted;
            state
                .approvals
                .resolve("r7", call_id, ApprovalDecision::Deny)
                .unwrap();
        }
    })
    .await;
    assert!(tainted_ask);
    assert!(!e.dir.path().join("b.ts").exists());
    finished(&ev);
}

#[tokio::test]
async fn terminal_tool_asks_with_argv_and_unknown_resolve_is_denied() {
    let m = mock(
        vec![
            call_step("run_terminal_command", json!({"argv":["ls"]}), 10),
            text_step("ok", 20),
        ],
        false,
    )
    .await;
    let e = env(&m.base, |_| {});
    let state = e.state.clone();
    let mut argv_seen = None;
    let ev = run(&e, request(&[]), "r8", |ev| {
        if let AgentEvent::ApprovalRequired { call_id, argv, .. } = ev {
            argv_seen = argv.clone();
            state
                .approvals
                .resolve("r8", call_id, ApprovalDecision::Deny)
                .unwrap();
        }
    })
    .await;
    // CODE-106: argv commands show the exact argv that would run (no PowerShell wrapper).
    let expected: Vec<String> = vec!["ls".to_string()];
    assert_eq!(argv_seen, Some(expected));
    assert!(ev.iter().any(|x| matches!(x, AgentEvent::ToolResult { is_error: true, output, .. } if output.contains("denied"))));
    assert!(matches!(
        e.state
            .approvals
            .resolve("other", "nope", ApprovalDecision::AllowOnce),
        Err(slate_lib::AppError::PermissionDenied(_))
    ));
}

#[tokio::test]
async fn abort_mid_stream_finishes_stopped_and_keeps_partial_text() {
    let m = mock(
        vec![vec![
            json!({"message":{"role":"assistant","content":"partial"},"done":false}),
            json!({"message":{"role":"assistant","content":"never"},"done":true}),
        ]],
        true,
    )
    .await;
    let e = env(&m.base, |_| {});
    let state = e.state.clone();
    let ev = tokio::time::timeout(
        Duration::from_secs(10),
        run(&e, request(&[]), "r9", move |ev| {
            if matches!(ev, AgentEvent::Stream(OllamaStreamChunk::TextDelta(_))) {
                state.cancel("r9");
            }
        }),
    )
    .await
    .expect("abort must end the run promptly");
    assert!(ev.iter().any(
        |x| matches!(x, AgentEvent::Stream(OllamaStreamChunk::TextDelta(t)) if t == "partial")
    ));
    assert_eq!(finished(&ev).0, MessageStatus::Stopped);
    assert!(!ev.iter().any(|x| matches!(x, AgentEvent::ToolCall { .. })));
}

fn hist(role: &str, content: &str) -> ApiMessage {
    ApiMessage {
        role: role.into(),
        content: content.into(),
        thinking: None,
        images: vec![],
        tool_calls: None,
        tool_name: None,
    }
}

fn history_turns() -> Vec<ApiMessage> {
    let mut call = hist("assistant", "reading");
    call.tool_calls = Some(vec![ApiToolCall {
        function: ApiToolFunction {
            name: "read_file".into(),
            arguments: json!({"path":"a.ts"}),
        },
    }]);
    let mut res = hist("tool", "let a = 1;");
    res.tool_name = Some("read_file".into());
    vec![
        hist("user", "first question"),
        call,
        res,
        hist("assistant", "first answer"),
        hist("user", "second question"),
        hist("assistant", "second answer"),
    ]
}

#[tokio::test]
async fn history_reaches_the_model_in_order_after_the_system_prefix() {
    let m = mock(vec![text_step("ok", 10)], false).await;
    let e = env(&m.base, |_| {});
    let mut req = request(&[]);
    req.history = history_turns();
    let ev = run(&e, req, "h1", |_| {}).await;
    assert_eq!(finished(&ev).0, MessageStatus::Complete);
    let bodies = m.bodies.lock().unwrap();
    let msgs = bodies[0]["messages"].as_array().unwrap();
    let got: Vec<(&str, &str)> = msgs
        .iter()
        .map(|x| (x["role"].as_str().unwrap(), x["content"].as_str().unwrap()))
        .collect();
    assert_eq!(got[0].0, "system");
    let roles: Vec<&str> = got.iter().map(|(r, _)| *r).collect();
    assert_eq!(
        roles,
        [
            "system",
            "user",
            "assistant",
            "tool",
            "assistant",
            "user",
            "assistant",
            "user"
        ]
    );
    assert_eq!(got[1].1, "first question");
    assert_eq!(got[2].1, "reading");
    // SEC-2: historical tool output is re-wrapped as untrusted data.
    assert!(
        got[3]
            .1
            .contains("<tool_output tool=\"read_file\" untrusted>")
    );
    assert!(got[3].1.contains("let a = 1;"));
    assert_eq!(got[4].1, "first answer");
    assert_eq!(got[5].1, "second question");
    assert_eq!(got[6].1, "second answer");
    assert!(got[7].1.starts_with("go"), "{}", got[7].1);
    // The latest user turn carries the dynamic <env> block; earlier turns stay byte-stable.
    assert_eq!(got.last().unwrap().0, "user");
    assert!(got.last().unwrap().1.starts_with("go\n\n<context>"));
    assert!(got.last().unwrap().1.contains("<env>"));
    assert!(got.last().unwrap().1.contains("OS:"));
    assert_eq!(msgs[2]["tool_calls"][0]["function"]["name"], "read_file");
    assert_eq!(msgs[3]["tool_name"], "read_file");
    assert!(bodies[0]["tools"].is_array());
}

#[tokio::test]
async fn oversized_history_drops_oldest_whole_turns_but_keeps_the_prefix() {
    let m = mock(vec![text_step("ok", 10)], false).await;
    let e = env(&m.base, |s| s.context_length = 4096);
    let mut req = request(&[]);
    let filler = "x".repeat(2500);
    req.history = vec![
        hist("user", &format!("old-1 {filler}")),
        hist("assistant", &filler),
        hist("user", "recent question"),
        hist("assistant", "recent answer"),
    ];
    let ev = run(&e, req, "h2", |_| {}).await;
    assert_eq!(finished(&ev).0, MessageStatus::Complete);
    let bodies = m.bodies.lock().unwrap();
    let msgs = bodies[0]["messages"].as_array().unwrap();
    assert_eq!(msgs[0]["role"], "system");
    let texts: Vec<&str> = msgs[1..]
        .iter()
        .map(|x| x["content"].as_str().unwrap())
        .collect();
    assert_eq!(texts.len(), 3);
    assert_eq!(texts[0], "recent question");
    assert_eq!(texts[1], "recent answer");
    assert!(texts[2].starts_with("go\n\n<context>"));
    assert!(texts[2].contains("<env>"));
}
