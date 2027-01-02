//! Task 1.1: atomic versioned persistence, migrations, corrupt-file recovery, read-only mode,
//! conversations, Rust-owned tabs, log redaction, diagnostics zip.
#![allow(clippy::field_reassign_with_default)]

use std::collections::HashMap;
use std::fs;
use std::io::{self, Write};
use std::path::Path;
use std::sync::Arc;

use serde_json::json;
use slate_lib::error::AppError;
use slate_lib::models::*;
use slate_lib::services::logging::{REDACTED, redact};
use slate_lib::services::persistence::{Persistence, write_atomic, write_atomic_with};
use slate_lib::services::workspace::{WorkspaceStore, merge_tabs};
use tempfile::TempDir;

fn setup() -> (TempDir, Arc<Persistence>) {
    let dir = tempfile::tempdir().unwrap();
    let p = Persistence::new(dir.path().join("config"), dir.path().join("data")).unwrap();
    (dir, Arc::new(p))
}

fn entries(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    v.sort();
    v
}

fn conversation(id: &str, tab: &str, updated: &str, text: &str) -> Conversation {
    Conversation {
        schema_version: CONVERSATION_SCHEMA_VERSION,
        id: id.into(),
        tab_id: tab.into(),
        title: format!("title {id}"),
        created_at: "2026-12-01T00:00:00Z".into(),
        updated_at: updated.into(),
        pinned: false,
        workspace_root: None,
        compaction: None,
        messages: vec![ChatMessage {
            id: format!("{id}-m1"),
            role: MessageRole::Assistant,
            timestamp: updated.into(),
            model: Some("slate-chat".into()),
            blocks: vec![MessageBlock::Text {
                id: "b".into(),
                content: text.into(),
            }],
            token_usage: None,
            attachment_ids: vec![],
            status: MessageStatus::Complete,
            error: None,
            variants: vec![],
            active_variant: 0,
            source: MessageSource::Typed,
        }],
    }
}

fn tab(id: &str, root: &str) -> ProjectTabState {
    ProjectTabState {
        id: id.into(),
        title: id.into(),
        workspace_root: root.into(),
        is_worktree: false,
        worktree_branch: None,
        active_conversation_id: None,
        open_file_path: None,
        right_drawer_tab: RightDrawerTab::Changes,
        bottom_terminal_open: false,
    }
}

// --- atomic writes ---------------------------------------------------------------------------

#[test]
fn persistence_atomic_test() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tabs.json");
    write_atomic(&path, b"{\"original\":true}").unwrap();

    // Failure injected mid-write: half the bytes are written, then the writer errors.
    let err = write_atomic_with(&path, |f| {
        f.write_all(b"{\"new\":")?;
        Err(io::Error::other("injected failure"))
    })
    .unwrap_err();
    assert_eq!(err.to_string(), "injected failure");
    assert_eq!(fs::read(&path).unwrap(), b"{\"original\":true}");
    assert_eq!(entries(dir.path()), vec!["tabs.json"], "no temp file left");

    // Retry succeeds and leaves nothing behind.
    write_atomic(&path, b"{\"new\":true}").unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"{\"new\":true}");
    assert_eq!(entries(dir.path()), vec!["tabs.json"]);
}

// --- migrations ------------------------------------------------------------------------------

#[test]
fn migration_test() {
    let (_d, p) = setup();
    let v1 = json!({"schemaVersion": 1, "themeMode": "light", "accentColor": "#ff0000", "contextLength": 8192});
    fs::write(p.settings_path(), serde_json::to_vec(&v1).unwrap()).unwrap();

    let s = p.load_settings();
    assert_eq!(s.appearance.theme, "light");
    assert_eq!(s.context_length, 8192);
    assert_eq!(s.schema_version, SETTINGS_SCHEMA_VERSION);

    // The backup is the untouched v1 file.
    let bak = p.config_dir().join("settings.json.bak-v1");
    let backup: serde_json::Value = serde_json::from_slice(&fs::read(bak).unwrap()).unwrap();
    assert_eq!(backup, v1);

    // The file on disk was rewritten at the current version.
    let disk: serde_json::Value =
        serde_json::from_slice(&fs::read(p.settings_path()).unwrap()).unwrap();
    assert_eq!(disk["schemaVersion"], json!(SETTINGS_SCHEMA_VERSION));
    assert_eq!(disk["appearance"]["theme"], "light");
    assert!(disk.get("themeMode").is_none());
    assert!(!p.is_read_only());
    assert!(p.take_notices().is_empty(), "a clean migration is silent");
}

#[test]
fn settings_v2_loads_with_v3_contract_defaults() {
    let (_d, p) = setup();
    let v2 = json!({
        "schemaVersion": 2,
        "thinkingSetting": null,
        "appearance": { "theme": "nord", "monoFont": "System" },
        "voice": { "style": "pillars", "micGain": 0.5 }
    });
    fs::write(p.settings_path(), serde_json::to_vec(&v2).unwrap()).unwrap();

    let s = p.load_settings();
    assert_eq!(s.schema_version, SETTINGS_SCHEMA_VERSION);
    assert_eq!(s.appearance.theme, "nord");
    assert_eq!(s.thinking_setting.as_deref(), Some("off"));
    assert_eq!(s.model_roles, Some(ModelRoles::default()));
    assert_eq!(s.context_safety, Some(ContextSafety::default()));
    assert_eq!(s.voice.style, "pillars");
    assert!((s.voice.mic_gain - 0.5).abs() < 1e-6);
    assert_eq!(s.voice.stt_engine, "parakeet");
    assert!(s.voice.vad_enabled);

    let disk: serde_json::Value =
        serde_json::from_slice(&fs::read(p.settings_path()).unwrap()).unwrap();
    assert_eq!(disk["schemaVersion"], json!(SETTINGS_SCHEMA_VERSION));
    assert!(disk["appearance"].get("monoFont").is_none());
    assert_eq!(disk["thinkingSetting"], json!("off"));
    assert!(p.config_dir().join("settings.json.bak-v2").exists());
}

#[test]
fn persisted_over_max_context_and_unset_thinking_are_repaired_on_load() {
    let (_d, p) = setup();
    let v3 = json!({
        "schemaVersion": SETTINGS_SCHEMA_VERSION,
        "contextLength": 99_999_999,
        "thinkingSetting": null,
        "contextSafety": { "warnRatio": 9.0, "reserveTokens": 99_999_999, "dropOldestTurn": true }
    });
    fs::write(p.settings_path(), serde_json::to_vec(&v3).unwrap()).unwrap();

    let s = p.load_settings();
    assert_eq!(s.context_length, MAX_CONTEXT_LENGTH);
    assert_eq!(s.thinking_setting.as_deref(), Some("off"));
    let safety = s.context_safety.expect("defaults fill safety");
    assert!((safety.warn_ratio - 1.0).abs() < 1e-6);
    assert_eq!(safety.reserve_tokens, MAX_CONTEXT_LENGTH);
}

#[test]
fn corrupt_file_test() {
    let (_d, p) = setup();
    fs::write(p.tabs_path(), b"{ this is not json").unwrap();

    let tabs = p.load_tabs();
    assert!(tabs.tabs.is_empty());
    assert!(!p.tabs_path().exists(), "the corrupt file was moved aside");
    let moved: Vec<_> = entries(p.data_dir())
        .into_iter()
        .filter(|n| n.starts_with("tabs.json.corrupt-"))
        .collect();
    assert_eq!(moved.len(), 1);
    assert_eq!(
        fs::read(p.data_dir().join(&moved[0])).unwrap(),
        b"{ this is not json"
    );

    let store = WorkspaceStore::load(p.clone());
    let _ = store; // tabs were already quarantined above
    let notices = p.take_notices();
    assert_eq!(notices.len(), 1, "{notices:?}");
    assert!(notices[0].contains("tabs.json"), "{}", notices[0]);
}

#[test]
fn corrupt_settings_in_snapshot_notices() {
    let (_d, p) = setup();
    fs::write(p.settings_path(), b"[1,2").unwrap();
    let store = WorkspaceStore::load(p.clone());
    let snap = store.snapshot();
    assert_eq!(snap.settings, AppSettings::default());
    assert_eq!(snap.notices.len(), 1);
    // Drained: a second load has none.
    assert!(store.snapshot().notices.is_empty());
}

#[test]
fn newer_schema_test() {
    let (_d, p) = setup();
    let future =
        json!({"schemaVersion": SETTINGS_SCHEMA_VERSION + 5, "contextLength": 4096, "newThing": 1});
    fs::write(p.settings_path(), serde_json::to_vec(&future).unwrap()).unwrap();

    let store = WorkspaceStore::load(p.clone());
    assert!(p.is_read_only());
    assert_eq!(store.settings().context_length, 4096, "best-effort read");
    let notices = store.snapshot().notices;
    assert!(
        notices.iter().any(|n| n.contains("newer version")),
        "{notices:?}"
    );

    let err = store.update_settings(&AppSettings::default()).unwrap_err();
    assert!(matches!(err, AppError::Migration(_)), "{err:?}");
    let err = p
        .save_conversation(&conversation("c1", "t", "2026-12-01T00:00:00Z", "x"))
        .unwrap_err();
    assert!(matches!(err, AppError::Migration(_)));
    let err = store.save(&store.snapshot()).unwrap_err();
    assert!(matches!(err, AppError::Migration(_)));

    // The newer file is untouched.
    let disk: serde_json::Value =
        serde_json::from_slice(&fs::read(p.settings_path()).unwrap()).unwrap();
    assert_eq!(disk, future);
}

#[test]
fn newer_incompatible_tabs_are_not_quarantined() {
    let (_d, p) = setup();
    let future = json!({
        "schemaVersion": SETTINGS_SCHEMA_VERSION + 5,
        "tabs": [{
            "id": "t1",
            "title": "future",
            "workspaceRoot": "",
            "isWorktree": false,
            "worktreeBranch": null,
            "activeConversationId": null,
            "openFilePath": null,
            "rightDrawerTab": "futureTabNotInThisBuild",
            "bottomTerminalOpen": false
        }],
        "activeTabId": "t1",
        "newField": true
    });
    fs::write(p.tabs_path(), serde_json::to_vec(&future).unwrap()).unwrap();

    let store = WorkspaceStore::load(p.clone());
    assert!(p.is_read_only());
    assert!(
        store.tabs().is_empty(),
        "defaults load when the newer shape is unknown"
    );
    // The original file must stay in place for the newer Slate to read after updating.
    assert!(p.tabs_path().exists());
    let disk: serde_json::Value =
        serde_json::from_slice(&fs::read(p.tabs_path()).unwrap()).unwrap();
    assert_eq!(disk, future);
    let corrupt = fs::read_dir(p.data_dir())
        .unwrap()
        .flatten()
        .filter(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("tabs.json.corrupt-")
        })
        .count();
    assert_eq!(corrupt, 0, "a newer schema file must never be quarantined");
}

#[test]
fn notices_after_first_load_go_to_the_notifier() {
    let (_d, p) = setup();
    let seen = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let sink = seen.clone();
    p.set_notifier(move |m| sink.lock().unwrap().push(m.to_string()));
    p.notice("early");
    assert_eq!(p.take_notices(), vec!["early".to_string()]);
    p.notice("late");
    assert!(p.take_notices().is_empty());
    assert_eq!(*seen.lock().unwrap(), vec!["late".to_string()]);
}

// --- settings --------------------------------------------------------------------------------

#[test]
fn settings_round_trip_and_validation() {
    let (_d, p) = setup();
    let store = WorkspaceStore::load(p.clone());
    let mut s = AppSettings::default();
    s.schema_version = 1; // stale value from the webview is re-stamped
    s.appearance.theme = "nord".into();
    store.update_settings(&s).unwrap();
    let again = WorkspaceStore::load(p.clone());
    assert_eq!(again.settings().appearance.theme, "nord");
    assert_eq!(again.settings().schema_version, SETTINGS_SCHEMA_VERSION);

    s.context_length = 10;
    assert!(matches!(
        store.update_settings(&s),
        Err(AppError::Config(_))
    ));
}

// --- conversations ---------------------------------------------------------------------------

#[test]
fn conversation_workspace_root_roundtrips() {
    let (_d, p) = setup();
    let mut c = conversation("w", "t1", "2026-12-01T00:00:00Z", "hi");
    c.workspace_root = Some("/repo/shop".into());
    p.save_conversation(&c).unwrap();
    let p2 = Persistence::new(p.config_dir(), p.data_dir()).unwrap();
    let list = p2.list_conversations(Some("t1"));
    assert_eq!(
        list.first().and_then(|s| s.workspace_root.as_deref()),
        Some("/repo/shop")
    );
    let loaded = p2.load_conversation("w").unwrap();
    assert_eq!(loaded.workspace_root.as_deref(), Some("/repo/shop"));
}

#[test]
fn conversations_crud_and_order() {
    let (_d, p) = setup();
    p.save_conversation(&conversation("a", "t1", "2026-12-01T00:00:00Z", "first"))
        .unwrap();
    p.save_conversation(&conversation(
        "b",
        "t1",
        "2026-12-03T00:00:00Z",
        "second   reply\nwith lines",
    ))
    .unwrap();
    let mut pinned = conversation("c", "t1", "2026-11-01T00:00:00Z", "old but pinned");
    pinned.pinned = true;
    p.save_conversation(&pinned).unwrap();
    p.save_conversation(&conversation(
        "d",
        "t2",
        "2026-12-05T00:00:00Z",
        "other tab",
    ))
    .unwrap();

    let list = p.list_conversations(Some("t1"));
    let ids: Vec<_> = list.iter().map(|s| s.id.as_str()).collect();
    assert_eq!(ids, ["c", "b", "a"]);
    assert_eq!(list[1].preview, "second reply with lines");
    assert_eq!(p.list_conversations(None).len(), 4);

    // A fresh store builds the index from disk.
    let p2 = Persistence::new(p.config_dir(), p.data_dir()).unwrap();
    assert_eq!(p2.list_conversations(Some("t1")).len(), 3);
    let loaded = p2.load_conversation("b").unwrap();
    assert_eq!(loaded.title, "title b");

    p.delete_conversation("b").unwrap();
    p.delete_conversation("b").unwrap(); // idempotent
    assert_eq!(p.list_conversations(Some("t1")).len(), 2);
    assert!(p.load_conversation("b").is_err());
}

#[test]
fn conversation_ids_cannot_escape() {
    let (_d, p) = setup();
    for id in ["../settings", "a/b", "..", ""] {
        assert!(
            matches!(p.load_conversation(id), Err(AppError::Config(_))),
            "{id}"
        );
        let mut c = conversation("x", "t", "2026-12-01T00:00:00Z", "x");
        c.id = id.into();
        assert!(p.save_conversation(&c).is_err(), "{id}");
    }
}

#[test]
fn older_conversations_without_compaction_load_and_compaction_roundtrips() {
    let (_d, p) = setup();
    // A v1 conversation written before compaction existed (no `compaction` key).
    let old = json!({
        "schemaVersion": 1,
        "id": "old-conv",
        "tabId": "tab-1",
        "title": "Old thread",
        "createdAt": "2026-12-01T00:00:00Z",
        "updatedAt": "2026-12-01T00:00:00Z",
        "pinned": false,
        "messages": []
    });
    let path = p.conversation_path("old-conv").unwrap();
    fs::write(&path, serde_json::to_vec(&old).unwrap()).unwrap();
    let loaded = p
        .load_conversation("old-conv")
        .expect("old file still loads");
    assert_eq!(loaded.id, "old-conv");
    assert!(loaded.compaction.is_none());

    let mut c = conversation("compacted", "tab-1", "2026-12-02T00:00:00Z", "reply");
    c.compaction = Some(ConversationCompaction {
        summary: "Goals and decisions summary".into(),
        through_message_id: "compacted-m1".into(),
        summarized_messages: 4,
        created_at: "2026-12-02T00:00:00Z".into(),
        model: Some("slate-unified".into()),
        source: "auto".into(),
    });
    p.save_conversation(&c).unwrap();
    let again = p.load_conversation("compacted").unwrap();
    assert_eq!(again.messages.len(), 1, "full history is kept");
    assert_eq!(
        again.compaction.unwrap().summary,
        "Goals and decisions summary"
    );
}

#[test]
fn corrupt_conversation_is_skipped_and_moved_aside() {
    let (_d, p) = setup();
    p.save_conversation(&conversation("ok", "t", "2026-12-01T00:00:00Z", "fine"))
        .unwrap();
    fs::write(p.conversations_dir().join("bad.json"), b"{\"id\": 3").unwrap();
    let p2 = Persistence::new(p.config_dir(), p.data_dir()).unwrap();
    let list = p2.list_conversations(None);
    assert_eq!(list.len(), 1);
    assert!(!p.conversations_dir().join("bad.json").exists());
    assert_eq!(p2.take_notices().len(), 1);
}

// --- tabs ------------------------------------------------------------------------------------

#[test]
fn open_tab_canonicalises_and_dedupes() {
    let (d, p) = setup();
    let project = d.path().join("proj");
    fs::create_dir_all(project.join("src")).unwrap();
    let store = WorkspaceStore::load(p.clone());

    let messy = format!("{}/src/..", project.display());
    let t = store.open_tab(&messy).unwrap();
    assert_eq!(t.title, "proj");
    assert_eq!(
        Path::new(&t.workspace_root),
        dunce::canonicalize(&project).unwrap()
    );
    let again = store.open_tab(project.to_str().unwrap()).unwrap();
    assert_eq!(again.id, t.id);
    assert_eq!(store.tabs().len(), 1);
    assert_eq!(
        store.tab_root(&t.id),
        Some(dunce::canonicalize(&project).unwrap())
    );

    // Persisted.
    let reloaded = WorkspaceStore::load(p.clone());
    assert_eq!(reloaded.tabs(), store.tabs());

    // Refusals: relative, missing, file, filesystem root, Slate's own data.
    assert!(store.open_tab("relative/path").is_err());
    assert!(
        store
            .open_tab(d.path().join("missing").to_str().unwrap())
            .is_err()
    );
    fs::write(d.path().join("file.txt"), b"x").unwrap();
    assert!(
        store
            .open_tab(d.path().join("file.txt").to_str().unwrap())
            .is_err()
    );
    #[cfg(unix)]
    assert!(matches!(
        store.open_tab("/"),
        Err(AppError::PermissionDenied(_))
    ));
    assert!(matches!(
        store.open_tab(p.data_dir().to_str().unwrap()),
        Err(AppError::PermissionDenied(_))
    ));

    store.close_tab(&t.id).unwrap();
    store.close_tab(&t.id).unwrap();
    assert!(store.tabs().is_empty());
}

#[test]
fn save_workspace_cannot_change_roots() {
    let current = vec![tab("rooted", "/home/u/proj"), tab("other", "/home/u/other")];
    let mut evil = tab("rooted", "/");
    evil.title = "renamed".into();
    evil.right_drawer_tab = RightDrawerTab::Session;
    let incoming = vec![tab("fresh", "/etc"), evil];

    let merged = merge_tabs(&current, &incoming).unwrap();
    let ids: Vec<_> = merged.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(
        ids,
        ["fresh", "rooted", "other"],
        "rooted tabs are never dropped by a save"
    );
    assert_eq!(merged[0].workspace_root, "", "webview tabs are root-less");
    assert_eq!(merged[1].workspace_root, "/home/u/proj");
    assert_eq!(merged[1].title, "renamed");
    assert_eq!(merged[1].right_drawer_tab, RightDrawerTab::Session);

    let mut bad = tab("../x", "");
    bad.title = "x".into();
    assert!(merge_tabs(&current, &[bad]).is_err());
}

#[test]
fn save_workspace_persists_tabs_and_drafts() {
    let (_d, p) = setup();
    let store = WorkspaceStore::load(p.clone());
    let mut snap = store.snapshot();
    snap.tabs = vec![tab("tab-1", ""), tab("tab-2", "")];
    snap.drafts = HashMap::from([
        ("tab-1".to_string(), "half a prompt".to_string()),
        ("tab-2".to_string(), String::new()),
    ]);
    store.save(&snap).unwrap();

    let again = WorkspaceStore::load(p.clone()).snapshot();
    assert_eq!(again.tabs.len(), 2);
    assert_eq!(again.drafts.len(), 1, "empty drafts are not stored");
    assert_eq!(again.drafts["tab-1"], "half a prompt");
    assert_eq!(again.schema_version, WORKSPACE_SCHEMA_VERSION);
}

#[test]
fn active_tab_roundtrips_and_missing_roots_are_flagged() {
    let (d, p) = setup();
    let project = d.path().join("proj");
    fs::create_dir_all(&project).unwrap();
    let store = WorkspaceStore::load(p.clone());
    let rooted = store.open_tab(project.to_str().unwrap()).unwrap();
    let mut snap = store.snapshot();
    assert_eq!(snap.active_tab_id.as_deref(), Some(rooted.id.as_str()));
    assert!(snap.unavailable_tabs.is_empty());

    snap.tabs.push(tab("tab-2", ""));
    snap.active_tab_id = Some("tab-2".into());
    snap.drafts
        .insert("tab-2".to_string(), "kept draft".to_string());
    store.save(&snap).unwrap();

    let reloaded = WorkspaceStore::load(p.clone());
    assert_eq!(reloaded.active_tab_id().as_deref(), Some("tab-2"));
    let snap2 = reloaded.snapshot();
    assert_eq!(snap2.tabs.len(), 2);
    assert_eq!(snap2.drafts["tab-2"], "kept draft");

    // A saved old active id that no longer exists falls back to the previous active tab.
    let mut fallback = snap2.clone();
    fallback.active_tab_id = Some("gone".into());
    reloaded.save(&fallback).unwrap();
    assert_eq!(
        WorkspaceStore::load(p.clone()).active_tab_id().as_deref(),
        Some("tab-2")
    );

    // Removing the folder flags the tab unavailable instead of crashing.
    fs::remove_dir_all(&project).unwrap();
    let after = WorkspaceStore::load(p.clone()).snapshot();
    assert_eq!(after.unavailable_tabs, vec![rooted.id.clone()]);

    // Older tabs.json without activeTabId still loads cleanly.
    let old = json!({"schemaVersion": 1, "tabs": []});
    fs::write(p.tabs_path(), serde_json::to_vec(&old).unwrap()).unwrap();
    let legacy = p.load_tabs();
    assert!(legacy.tabs.is_empty());
    assert!(legacy.active_tab_id.is_none());
}

// --- logging ---------------------------------------------------------------------------------

#[test]
fn log_redaction_test() {
    let line = r#"chat request prompt="tell me the launch codes" Authorization: Bearer abc.def-123 key sk-proj-ABCDEFGHIJKLMNOPQRSTUV url http://user:pw@host:1/x {"content":"my secret diary","model":"qwen3"}"#;
    let out = redact(line).into_owned();
    for leaked in [
        "launch codes",
        "abc.def-123",
        "sk-proj-ABCDEFGHIJKLMNOPQRSTUV",
        "user:pw",
        "secret diary",
    ] {
        assert!(!out.contains(leaked), "leaked `{leaked}` in {out}");
    }
    assert!(out.contains(REDACTED));
    assert!(out.contains("\"model\":\"qwen3\""), "{out}");
    assert!(out.contains("chat request"), "{out}");

    for (input, leaked) in [
        ("x-api-key: 12345secret", "12345secret"),
        (
            "ghp_abcdefghijklmnopqrstuvwxyz0123",
            "ghp_abcdefghijklmnopqrstuvwxyz0123",
        ),
        ("api_key=hunter2hunter2", "hunter2hunter2"),
        ("password: swordfish", "swordfish"),
        ("AKIAABCDEFGHIJKLMNOP", "AKIAABCDEFGHIJKLMNOP"),
    ] {
        let out = redact(input);
        assert!(!out.contains(leaked), "{input} -> {out}");
    }
    assert_eq!(
        redact("stream done in 120 ms, 42 tok/s"),
        "stream done in 120 ms, 42 tok/s"
    );
}

#[test]
fn crash_file_is_written() {
    let dir = tempfile::tempdir().unwrap();
    let path = slate_lib::services::logging::write_crash_file(dir.path(), "boom").unwrap();
    assert!(
        path.file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("crash-")
    );
    assert_eq!(fs::read_to_string(path).unwrap(), "boom");
}

#[test]
fn log_tail_reads_newest_log_redacted() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(
        dir.path().join("slate.log"),
        "a\nAuthorization: Bearer zzzzzz\nlast line\n",
    )
    .unwrap();
    let tail = slate_lib::services::logging::log_tail(dir.path(), 1024).unwrap();
    assert!(
        tail.contains("last line") && !tail.contains("zzzzzz"),
        "{tail}"
    );
}

// --- diagnostics -----------------------------------------------------------------------------

#[test]
fn diagnostics_zip_and_settings_redaction() {
    let dir = tempfile::tempdir().unwrap();
    let mut s = AppSettings::default();
    s.ollama_base_url = "http://admin:hunter2@localhost:11434".into();
    let settings = slate_lib::commands::diagnostics::settings_json(&s).unwrap();
    assert!(!settings.contains("hunter2"), "{settings}");

    let path = slate_lib::commands::diagnostics::write_bundle(
        dir.path(),
        &[
            ("versions.txt", "slate 0.1".into()),
            ("settings.json", settings),
        ],
    )
    .unwrap();
    let bytes = fs::read(&path).unwrap();
    assert_eq!(&bytes[..2], b"PK");
    let mut zip = zip::ZipArchive::new(io::Cursor::new(bytes)).unwrap();
    assert_eq!(zip.len(), 2);
    let mut names: Vec<_> = (0..zip.len())
        .map(|i| zip.by_index(i).unwrap().name().unwrap().to_string())
        .collect();
    names.sort();
    assert_eq!(names, ["settings.json", "versions.txt"]);
}
