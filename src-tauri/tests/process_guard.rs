//! Review Focus #5 (part): a guarded child tree dies with its guard; processes started
//! outside the guard (e.g. a pre-existing Ollama) survive.

use std::time::{Duration, Instant};

use slate_lib::services::process_guard::ProcessGuard;

#[cfg(unix)]
fn alive(pid: i32) -> bool {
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

#[cfg(unix)]
async fn wait_dead(pids: &[i32], within: Duration) -> bool {
    let start = Instant::now();
    while start.elapsed() < within {
        if pids.iter().all(|p| !alive(*p)) {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    false
}

#[cfg(unix)]
async fn spawn_tree(script: &str) -> (slate_lib::services::process_guard::GuardedChild, Vec<i32>) {
    use tokio::io::{AsyncBufReadExt, BufReader};
    let mut cmd = tokio::process::Command::new("sh");
    cmd.arg("-c")
        .arg(script)
        .stdout(std::process::Stdio::piped());
    let mut guard = ProcessGuard::spawn(cmd).unwrap();
    let mut lines = BufReader::new(guard.take_stdout().unwrap()).lines();
    let mut pids = Vec::new();
    for _ in 0..2 {
        let l = tokio::time::timeout(Duration::from_secs(5), lines.next_line())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        pids.push(l.trim().parse::<i32>().unwrap());
    }
    (guard, pids)
}

#[cfg(unix)]
#[tokio::test]
async fn drop_kills_whole_tree_but_not_outsiders() {
    let mut outsider = std::process::Command::new("sleep")
        .arg("60")
        .spawn()
        .unwrap();
    let outsider_pid = outsider.id() as i32;

    let (guard, pids) = spawn_tree("sleep 60 & echo $!; echo $$; sleep 60").await;
    assert!(pids.iter().all(|p| alive(*p)), "tree should be running");
    assert_eq!(guard.id(), Some(pids[1] as u32));
    drop(guard);
    assert!(
        wait_dead(&pids, Duration::from_secs(3)).await,
        "whole tree must die within 3 s"
    );
    assert!(
        alive(outsider_pid),
        "a process started outside the guard survives"
    );
    outsider.kill().unwrap();
    outsider.wait().unwrap();
}

#[cfg(unix)]
#[tokio::test]
async fn shutdown_is_graceful_then_kills_after_grace() {
    // Leader honours SIGTERM → exits quickly, background child killed too.
    let (guard, pids) = spawn_tree("sleep 60 & echo $!; echo $$; exec sleep 60").await;
    let start = Instant::now();
    let st = guard.shutdown(Duration::from_secs(2)).await.unwrap();
    assert!(st.is_some());
    assert!(
        start.elapsed() < Duration::from_millis(1500),
        "SIGTERM path should not wait for the grace period"
    );
    assert!(wait_dead(&pids, Duration::from_secs(3)).await);

    // Leader ignores SIGTERM → killed after the grace period.
    let (guard, pids) =
        spawn_tree("trap '' TERM; sleep 60 & echo $!; echo $$; while :; do sleep 1; done").await;
    let start = Instant::now();
    guard.shutdown(Duration::from_millis(400)).await.unwrap();
    assert!(start.elapsed() >= Duration::from_millis(400));
    assert!(
        wait_dead(&pids, Duration::from_secs(3)).await,
        "SIGKILL after grace must take the tree down"
    );
}

#[cfg(unix)]
#[tokio::test]
async fn exited_child_reports_status() {
    let mut cmd = tokio::process::Command::new("sh");
    cmd.arg("-c").arg("exit 3");
    let mut guard = ProcessGuard::spawn(cmd).unwrap();
    let st = guard.wait().await.unwrap();
    assert_eq!(st.code(), Some(3));
    assert_eq!(guard.try_wait().unwrap().map(|s| s.code()), Some(Some(3)));
}

#[tokio::test]
async fn missing_program_is_io_error() {
    let cmd = tokio::process::Command::new("slate-definitely-not-a-program");
    let err = ProcessGuard::spawn(cmd).unwrap_err();
    assert!(matches!(err, slate_lib::error::AppError::Io(_)), "{err:?}");
}

/// Windows CI: `cmd /c start /b ping ... & ping ...` puts a grandchild in the job; dropping the
/// guard terminates the job (KILL_ON_JOB_CLOSE) and with it the whole tree.
/// `ping` is used instead of `timeout.exe`: timeout exits at once when stdin is not a console
/// (as on hosted runners), so it never stayed alive to be counted.
#[cfg(windows)]
#[tokio::test]
async fn drop_kills_job_tree_windows() {
    use std::process::Command as StdCommand;
    fn ping_pids() -> Vec<u32> {
        let out = StdCommand::new("tasklist")
            .args(["/FI", "IMAGENAME eq PING.EXE", "/FO", "CSV", "/NH"])
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .filter_map(|l| l.split(',').nth(1))
            .filter_map(|p| p.trim_matches('"').parse().ok())
            .collect()
    }
    let before = ping_pids();
    let mut outsider = StdCommand::new("cmd")
        .args(["/c", "ping", "-n", "61", "127.0.0.1", ">", "nul"])
        .spawn()
        .unwrap();
    let mut cmd = tokio::process::Command::new("cmd");
    cmd.args([
        "/c",
        "start",
        "/b",
        "ping",
        "-n",
        "61",
        "127.0.0.1",
        ">",
        "nul",
        "&",
        "ping",
        "-n",
        "61",
        "127.0.0.1",
        ">",
        "nul",
    ]);
    let guard = ProcessGuard::spawn(cmd).unwrap();
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let during: Vec<u32> = ping_pids()
        .into_iter()
        .filter(|p| !before.contains(p))
        .collect();
    assert!(
        during.len() >= 3,
        "outsider + 2 guarded pings expected, got {during:?}"
    );
    drop(guard);
    let start = Instant::now();
    let mut remaining = during.clone();
    while start.elapsed() < Duration::from_secs(3) {
        let now = ping_pids();
        remaining = during.iter().copied().filter(|p| now.contains(p)).collect();
        if remaining.len() == 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(
        remaining.len(),
        1,
        "only the outsider's ping survives: {remaining:?}"
    );
    let _ = outsider.kill();
    let _ = outsider.wait();
    let _ = StdCommand::new("taskkill")
        .args(["/F", "/PID", &remaining[0].to_string()])
        .output();
}
