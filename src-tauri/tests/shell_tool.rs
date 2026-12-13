//! Task 3.8: `run_terminal_command` with real commands (Linux). Windows PowerShell path is
//! exercised on Windows CI only.
#![cfg(unix)]

use std::time::{Duration, Instant};

use serde_json::json;
use slate_lib::models::AppSettings;
use slate_lib::services::agent::policy::Verdict;
use slate_lib::services::agent::tools::shell;
use slate_lib::services::shell_policy::{assess, parse_invocation};
use slate_lib::services::workspace::Sandbox;
use tokio_util::sync::CancellationToken;

fn setup() -> (tempfile::TempDir, Sandbox) {
    let tmp = tempfile::tempdir().unwrap();
    let root = dunce::canonicalize(tmp.path()).unwrap();
    std::fs::create_dir(root.join("sub")).unwrap();
    (tmp, Sandbox::new(root, false, vec![]))
}

async fn run(
    sb: &Sandbox,
    args: serde_json::Value,
) -> slate_lib::services::agent::tools::ToolOutput {
    shell::run(sb, &args, &CancellationToken::new()).await
}

fn alive(pid: i32) -> bool {
    match std::fs::read_to_string(format!("/proc/{pid}/stat")) {
        Ok(s) => !s
            .rsplit(')')
            .next()
            .unwrap_or("")
            .trim_start()
            .starts_with('Z'),
        // An unreadable `stat` is not proof of death (the entry can be mid-teardown).
        // Ask the kernel whether the pid still exists, the same fallback
        // `tests/process_guard.rs` uses; treating the read error as death ended the
        // poll early and left this test flaky on hosted Linux runners.
        Err(_) => unsafe { libc::kill(pid, 0) == 0 },
    }
}

#[tokio::test]
async fn echo_and_argv_have_no_shell_interpretation() {
    let (_t, sb) = setup();
    let o = run(&sb, json!({"command": "echo hello"})).await;
    assert_eq!(o.text, "exit code: 0\nhello\n");
    assert!(!o.is_error);
    let o = run(&sb, json!({"argv": ["echo", "a;b", "$HOME", "`id`"]})).await;
    assert_eq!(o.text, "exit code: 0\na;b $HOME `id`\n");
}

#[tokio::test]
async fn exit_code_and_merged_streams() {
    let (_t, sb) = setup();
    let o = run(
        &sb,
        json!({"argv": ["sh", "-c", "echo out; echo err 1>&2; exit 3"]}),
    )
    .await;
    assert!(o.is_error);
    assert!(o.text.starts_with("exit code: 3\n"), "{}", o.text);
    assert!(o.text.contains("out") && o.text.contains("err"));
    let o = run(&sb, json!({"argv": ["definitely-not-a-program-xyz"]})).await;
    assert!(o.is_error);
}

#[tokio::test]
async fn cwd_is_confined_to_the_workspace() {
    let (t, sb) = setup();
    let o = run(&sb, json!({"command": "pwd", "cwd": "sub"})).await;
    assert!(o.text.trim_end().ends_with("/sub"), "{}", o.text);
    for bad in ["..", "../..", "/tmp", "sub/../.."] {
        let o = run(&sb, json!({"command": "pwd", "cwd": bad})).await;
        assert!(o.is_error, "{bad}");
        assert!(o.text.contains("PathEscape"), "{bad}: {}", o.text);
    }
    std::fs::write(t.path().join("f"), "x").unwrap();
    let o = run(&sb, json!({"command": "pwd", "cwd": "f"})).await;
    assert!(o.is_error);
}

#[tokio::test]
async fn timeout_kills_the_whole_tree() {
    let (_t, sb) = setup();
    let start = Instant::now();
    let o = run(
        &sb,
        json!({"command": "sleep 300 & echo $!; wait", "timeout_secs": 1}),
    )
    .await;
    assert!(start.elapsed() < Duration::from_secs(15));
    assert!(o.is_error);
    assert!(o.text.contains("timed out after 1s"), "{}", o.text);
    let pid: i32 = o
        .text
        .lines()
        .find_map(|l| l.trim().parse().ok())
        .expect("grandchild pid in output");
    let t0 = Instant::now();
    while alive(pid) && t0.elapsed() < Duration::from_secs(3) {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(
        !alive(pid),
        "grandchild {pid} survived the timeout ({:?})",
        std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()
    );
}

#[tokio::test]
async fn abort_kills_the_command() {
    let (_t, sb) = setup();
    let cancel = CancellationToken::new();
    let c2 = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(300)).await;
        c2.cancel();
    });
    let start = Instant::now();
    let o = shell::run(&sb, &json!({"argv": ["sleep", "300"]}), &cancel).await;
    assert!(start.elapsed() < Duration::from_secs(10));
    assert!(o.is_error && o.text.contains("cancelled"), "{}", o.text);
}

#[tokio::test]
async fn output_is_capped_head_and_tail() {
    let (_t, sb) = setup();
    let o = run(&sb, json!({"command": "seq 1 40000"})).await;
    assert!(o.truncated);
    assert!(o.text.chars().count() < 33_000, "{}", o.text.len());
    assert!(o.text.starts_with("exit code: 0\n1\n2\n"));
    assert!(o.text.contains("[output truncated:"));
    assert!(o.text.trim_end().ends_with("40000"));
    let small = run(&sb, json!({"command": "seq 1 10"})).await;
    assert!(!small.truncated);
}

#[tokio::test]
async fn secrets_are_not_passed_to_the_child() {
    let (_t, sb) = setup();
    // SAFETY: single test touching these names; no other thread reads them.
    unsafe {
        std::env::set_var("SLATE_TEST_API_KEY", "k1");
        std::env::set_var("GITHUB_TOKEN", "k2");
        std::env::set_var("AWS_SECRET_ACCESS_KEY", "k3");
        std::env::set_var("OPENAI_API_KEY", "k4");
        std::env::set_var("MY_SECRET_THING", "k5");
        std::env::set_var("AWS_REGION", "k6");
    }
    let o = run(&sb, json!({"argv": ["env"]})).await;
    for k in [
        "k1", "k2", "k3", "k4", "k5", "k6", "API_KEY", "TOKEN", "SECRET", "AWS_",
    ] {
        assert!(!o.text.contains(k), "leaked {k}: {}", o.text);
    }
    assert!(o.text.contains("PATH="));
    for (k, _) in shell::scrubbed_env() {
        let k = k.to_string_lossy().to_ascii_uppercase();
        assert!(!k.ends_with("_KEY") && !k.ends_with("_TOKEN") && !k.contains("SECRET"));
    }
}

#[test]
fn policy_matrix() {
    let on = AppSettings {
        auto_approve_shell: true,
        shell_allowlist: vec!["npm test".into(), "git status".into()],
        ..AppSettings::default()
    };
    let v = |s: &AppSettings, c: &str, tainted: bool| {
        let inv = parse_invocation(&json!({"command": c})).unwrap();
        assess(s, &inv, tainted, None).classification.verdict
    };
    assert_eq!(v(&on, "npm test", false), Verdict::Auto);
    assert_eq!(v(&on, "git status", false), Verdict::Auto);
    assert_eq!(v(&on, "npm test", true), Verdict::Ask);
    assert_eq!(v(&on, "npm test; rm -rf x", false), Verdict::Ask);
    assert_eq!(v(&on, "npm install", false), Verdict::Ask);
    assert_eq!(v(&on, "rm -rf node_modules", false), Verdict::Ask);
    let off = AppSettings {
        auto_approve_shell: false,
        ..on.clone()
    };
    assert_eq!(v(&off, "npm test", false), Verdict::Ask);
    assert_eq!(v(&AppSettings::default(), "ls", false), Verdict::Ask);
}
