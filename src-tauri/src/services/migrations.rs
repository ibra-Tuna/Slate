//! Ordered schema migrations for persisted root files (Task 1.1).
//!
//! Each file kind has a current version (`models::*_SCHEMA_VERSION`) and a list of steps; step
//! `n` upgrades a JSON value from version `n` to `n + 1`. Steps work on raw JSON so they can
//! read fields the current Rust types no longer have. `Persistence` copies the file to
//! `<file>.bak-v<N>` before running them.
//!
//! History:
//! - settings v1 → v2: `themeMode` → `appearance.theme` (`"system"` → `followSystem: true`),
//!   `accentColor` dropped (D-1: neutral by default).

use serde_json::{Map, Value, json};

use crate::error::AppError;
use crate::models::{
    CONVERSATION_SCHEMA_VERSION, SETTINGS_SCHEMA_VERSION, WORKSPACE_SCHEMA_VERSION,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FileKind {
    Settings,
    Tabs,
    Prompts,
    Conversation,
}

type Step = fn(&mut Map<String, Value>) -> Result<(), AppError>;

pub fn current_version(kind: FileKind) -> u32 {
    match kind {
        FileKind::Settings => SETTINGS_SCHEMA_VERSION,
        FileKind::Tabs | FileKind::Prompts => WORKSPACE_SCHEMA_VERSION,
        FileKind::Conversation => CONVERSATION_SCHEMA_VERSION,
    }
}

/// `steps(kind)[i]` migrates version `i + 1` to `i + 2`.
fn steps(kind: FileKind) -> &'static [Step] {
    match kind {
        FileKind::Settings => &[settings_v1_to_v2],
        FileKind::Tabs | FileKind::Prompts | FileKind::Conversation => &[],
    }
}

/// `schemaVersion` of a stored value; files from before versioning count as v1.
pub fn schema_version_of(value: &Value) -> u32 {
    value
        .get("schemaVersion")
        .and_then(Value::as_u64)
        .and_then(|v| u32::try_from(v).ok())
        .filter(|v| *v >= 1)
        .unwrap_or(1)
}

/// Runs every step from `from` to the current version and stamps `schemaVersion`.
pub fn migrate(kind: FileKind, mut value: Value, from: u32) -> Result<Value, AppError> {
    let target = current_version(kind);
    let obj = value
        .as_object_mut()
        .ok_or_else(|| AppError::Migration("expected a JSON object".into()))?;
    let steps = steps(kind);
    for version in from.max(1)..target {
        let step = steps
            .get((version - 1) as usize)
            .ok_or_else(|| AppError::Migration(format!("no migration from {kind:?} v{version}")))?;
        step(obj)?;
    }
    obj.insert("schemaVersion".into(), json!(target));
    Ok(value)
}

const THEME_IDS: &[&str] = &[
    "dark", "light", "oled", "nocturne", "moss", "dusk", "espresso", "nord", "oceanic", "sand",
    "mist", "lavender",
];

fn settings_v1_to_v2(s: &mut Map<String, Value>) -> Result<(), AppError> {
    let theme_mode = s.remove("themeMode");
    s.remove("accentColor");
    let Some(mode) = theme_mode.as_ref().and_then(Value::as_str) else {
        return Ok(());
    };
    let appearance = s
        .entry("appearance")
        .or_insert_with(|| Value::Object(Map::new()));
    let Some(appearance) = appearance.as_object_mut() else {
        return Err(AppError::Migration("`appearance` is not an object".into()));
    };
    // An explicit v2-style theme already present wins.
    if appearance.get("theme").and_then(Value::as_str).is_some() {
        return Ok(());
    }
    let mode = mode.to_ascii_lowercase();
    if mode == "system" || mode == "auto" {
        appearance.insert("followSystem".into(), json!(true));
        appearance.insert("theme".into(), json!("dark"));
    } else if THEME_IDS.contains(&mode.as_str()) {
        appearance.insert("theme".into(), json!(mode));
    } else {
        appearance.insert("theme".into(), json!("dark"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_theme_mode_moves_to_appearance() {
        let v = migrate(
            FileKind::Settings,
            json!({"schemaVersion":1,"themeMode":"light","accentColor":"#f00"}),
            1,
        )
        .unwrap();
        assert_eq!(v["appearance"]["theme"], "light");
        assert!(v.get("themeMode").is_none() && v.get("accentColor").is_none());
        assert_eq!(v["schemaVersion"], json!(SETTINGS_SCHEMA_VERSION));
    }

    #[test]
    fn system_mode_follows_system() {
        let v = migrate(FileKind::Settings, json!({"themeMode":"system"}), 1).unwrap();
        assert_eq!(v["appearance"]["followSystem"], true);
        assert_eq!(v["appearance"]["theme"], "dark");
    }

    #[test]
    fn missing_version_is_v1() {
        assert_eq!(schema_version_of(&json!({})), 1);
        assert_eq!(schema_version_of(&json!({"schemaVersion": 3})), 3);
    }
}
