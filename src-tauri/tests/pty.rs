//! Task 4.1: real PTY on Unix. Echo, raw bytes, resize, close kills the child tree.
#![cfg(unix)]

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use slate_lib::services::pty::{PtyManager, TermEvent, TermSink};

fn collector() -> (TermSink, Arc<Mutex<Vec<TermEvent>>>) {
    let events = Arc::new(Mutex::new(Vec::new()));
    let e2 = events.clone();
    let sink: TermSink = Arc::new(move |ev| e2.lock().unwrap().push(ev));
    (sink, events)
}

fn data(events: &Mutex<Vec<TermEvent>>) -> Vec<u8> {
    events
        .lock()
        .unwrap()
        .iter()
        .filter_map(|e| match e {
            TermEvent::Data(b) => Some(b.clone()),
            _ => None,
        })
        .flatten()
        .collect()
}

fn exited(events: &Mutex<Vec<TermEvent>>) -> Option<Option<i32>> {
    events.lock().unwrap().iter().find_map(|e| match e {
        TermEvent::Exited { code } => Some(*code),
        _ => None,
    })
}

fn wait_for(mut f: impl FnMut() -> bool, secs: u64) -> bool {
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(secs) {
        if f() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    false
}

fn sh() -> Option<(PathBuf, Vec<String>)> {
    Some((PathBuf::from("/bin/sh"), vec![]))
}

fn alive(pid: i32) -> bool {
    let stat = format!("/proc/{pid}/stat");
    match std::fs::read_to_string(&stat) {
        Ok(s) => !s
            .rsplit(')')
            .next()
            .unwrap_or("")
            .trim_start()
            .starts_with('Z'),
        // macOS and other Unix systems have no /proc: ask the system with signal 0 (CODE-69).
        Err(_) => std::process::Command::new("kill")
            .args(["-0", &pid.to_string()])
            .status()
            .map(|s| s.success())
            .unwrap_or(false),
    }
}

#[test]
fn echo_roundtrip_and_cwd() {
    let dir = tempfile::tempdir().unwrap();
    let m = PtyManager::new();
    let (sink, ev) = collector();
    m.spawn("t1", dir.path(), 80, 24, sh(), sink).unwrap();
    m.write("t1", b"echo hi-$((20+22)); pwd\r").unwrap();
    let canon = dir.path().canonicalize().unwrap();
    assert!(wait_for(
        || {
            let d = String::from_utf8_lossy(&data(&ev)).to_string();
            d.contains("hi-42") && d.contains(canon.to_str().unwrap())
        },
        10
    ));
    m.kill("t1");
}

#[test]
fn environment_is_scrubbed() {
    // SAFETY: test-only; no other thread in this test reads the variable.
    unsafe { std::env::set_var("SLATE_SECRET_TOKEN", "leak-me") };
    let dir = tempfile::tempdir().unwrap();
    let m = PtyManager::new();
    let (sink, ev) = collector();
    m.spawn("t2", dir.path(), 80, 24, sh(), sink).unwrap();
    m.write("t2", b"echo tok=[${SLATE_SECRET_TOKEN}] term=$TERM\r")
        .unwrap();
    assert!(wait_for(
        || String::from_utf8_lossy(&data(&ev)).contains("term=xterm-256color"),
        10
    ));
    let d = String::from_utf8_lossy(&data(&ev)).to_string();
    assert!(!d.contains("leak-me"), "{d}");
    m.kill("t2");
}

#[test]
fn output_is_raw_bytes_not_lossy() {
    let dir = tempfile::tempdir().unwrap();
    let m = PtyManager::new();
    let (sink, ev) = collector();
    m.spawn("t3", dir.path(), 80, 24, sh(), sink).unwrap();
    // Invalid UTF-8 (lone 0xFF) must survive untouched.
    m.write("t3", b"printf 'A\\377B\\n'\r").unwrap();
    assert!(wait_for(
        || data(&ev).windows(3).any(|w| w == [b'A', 0xFF, b'B']),
        10
    ));
    m.kill("t3");
}

#[test]
fn resize_updates_winsize() {
    let dir = tempfile::tempdir().unwrap();
    let m = PtyManager::new();
    let (sink, ev) = collector();
    m.spawn("t4", dir.path(), 80, 24, sh(), sink).unwrap();
    assert_eq!(m.get_size("t4"), Some((80, 24)));
    m.resize("t4", 132, 43).unwrap();
    assert_eq!(m.get_size("t4"), Some((132, 43)));
    m.write("t4", b"stty size\r").unwrap();
    assert!(wait_for(
        || String::from_utf8_lossy(&data(&ev)).contains("43 132"),
        10
    ));
    m.kill("t4");
}

#[test]
fn shell_exit_emits_exited_with_code() {
    let dir = tempfile::tempdir().unwrap();
    let m = PtyManager::new();
    let (sink, ev) = collector();
    m.spawn("t5", dir.path(), 80, 24, sh(), sink).unwrap();
    m.write("t5", b"exit 7\r").unwrap();
    assert!(wait_for(|| exited(&ev).is_some(), 10));
    assert_eq!(exited(&ev), Some(Some(7)));
    assert!(!m.is_alive("t5"));
    assert!(m.write("t5", b"x").is_err());
    m.kill("t5");
}

#[test]
fn kill_ends_child_and_background_job() {
    let dir = tempfile::tempdir().unwrap();
    let m = PtyManager::new();
    let (sink, ev) = collector();
    m.spawn("t6", dir.path(), 80, 24, sh(), sink).unwrap();
    m.write("t6", b"sleep 300 & echo bg=$!\r").unwrap();
    assert!(wait_for(
        || {
            let s = String::from_utf8_lossy(&data(&ev)).to_string();
            s.split("bg=")
                .nth(1)
                .is_some_and(|r| r.chars().next().is_some_and(|c| c.is_ascii_digit()))
        },
        10
    ));
    let d = String::from_utf8_lossy(&data(&ev)).to_string();
    let bg: i32 = d
        .split("bg=")
        .last()
        .unwrap()
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .collect::<String>()
        .parse()
        .unwrap();
    let shell = m.pid("t6").unwrap() as i32;
    assert!(alive(shell) && alive(bg));
    m.kill("t6");
    assert!(
        wait_for(|| !alive(shell) && !alive(bg), 10),
        "tree must die shell={} bg={}",
        alive(shell),
        alive(bg)
    );
}

#[test]
fn dropping_with_nobody_draining_does_not_hang() {
    let dir = tempfile::tempdir().unwrap();
    let start = Instant::now();
    {
        let m = PtyManager::new();
        let sink: TermSink = Arc::new(|_| std::thread::sleep(Duration::from_millis(1)));
        m.spawn("t7", dir.path(), 80, 24, sh(), sink).unwrap();
        m.write("t7", b"yes | head -c 2000000\r").unwrap();
        std::thread::sleep(Duration::from_millis(100));
        m.kill_all();
    }
    assert!(start.elapsed() < Duration::from_secs(5));
}

#[test]
fn respawn_replaces_session() {
    let dir = tempfile::tempdir().unwrap();
    let m = PtyManager::new();
    let (s1, _e1) = collector();
    m.spawn("t8", dir.path(), 80, 24, sh(), s1).unwrap();
    let p1 = m.pid("t8").unwrap() as i32;
    let (s2, _e2) = collector();
    m.spawn("t8", dir.path(), 80, 24, sh(), s2).unwrap();
    let p2 = m.pid("t8").unwrap() as i32;
    assert_ne!(p1, p2);
    assert!(wait_for(|| !alive(p1), 10));
    m.kill_all();
}
