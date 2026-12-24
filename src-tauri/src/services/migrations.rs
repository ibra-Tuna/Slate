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
//! - settings v2 → v3: `appearance.monoFont` dropped (one universal font), `thinkingSetting`
//!   defaults to `"off"` when unset, and `modelRoles` / `contextSafety` / voice fields get
//!   safe defaults. Existing explicit choices are preserved.

use serde_json::{Map, Value, json};

use crate::error::AppError;
use crate::models::{
    AppSettings, CONVERSATION_SCHEMA_VERSION, DEFAULT_THINKING_SETTING, MAX_CONTEXT_LENGTH,
    MIN_CONTEXT_LENGTH, SETTINGS_SCHEMA_VERSION, WORKSPACE_SCHEMA_VERSION,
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
        FileKind::Settings => &[settings_v1_to_v2, settings_v2_to_v3],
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

/// v2 → v3 (v0.4.x foundation). Adds new contract fields with safe defaults, drops the
/// split mono-font key, and replaces an unset/null thinking setting with the explicit `"off"`.
fn settings_v2_to_v3(s: &mut Map<String, Value>) -> Result<(), AppError> {
    if let Some(Value::Object(appearance)) = s.get_mut("appearance") {
        appearance.remove("monoFont");
    }
    // Older builds allowed arbitrary ceilings; clamp them into the current persisted range.
    if let Some(context_length) = s.get("contextLength").and_then(Value::as_u64) {
        let clamped =
            context_length.clamp(u64::from(MIN_CONTEXT_LENGTH), u64::from(MAX_CONTEXT_LENGTH));
        s.insert("contextLength".into(), json!(clamped));
    }
    if matches!(s.get("thinkingSetting"), None | Some(Value::Null)) {
        s.insert("thinkingSetting".into(), json!(DEFAULT_THINKING_SETTING));
    }
    let defaults = serde_json::to_value(AppSettings::default())
        .map_err(|e| AppError::Migration(format!("settings v3 defaults: {e}")))?;
    let def = defaults
        .as_object()
        .ok_or_else(|| AppError::Migration("settings v3 defaults are not an object".into()))?;
    for key in ["modelRoles", "contextSafety"] {
        if matches!(s.get(key), None | Some(Value::Null)) {
            s.insert(key.into(), def[key].clone());
        }
    }
    match s.get_mut("voice") {
        Some(Value::Object(voice)) => {
            if let Some(Value::Object(def_voice)) = def.get("voice") {
                for (key, value) in def_voice {
                    voice.entry(key.clone()).or_insert_with(|| value.clone());
                }
            }
        }
        _ => {
            s.insert("voice".into(), def["voice"].clone());
        }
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

    #[test]
    fn settings_v2_upgrades_to_v3_contract() {
        let v = migrate(
            FileKind::Settings,
            json!({
                "schemaVersion": 2,
                "appearance": { "theme": "nord", "monoFont": "System" },
                "thinkingSetting": null,
                "voice": { "style": "pillars" }
            }),
            2,
        )
        .unwrap();
        assert_eq!(v["schemaVersion"], json!(SETTINGS_SCHEMA_VERSION));
        assert_eq!(v["appearance"]["theme"], "nord");
        assert!(v["appearance"].get("monoFont").is_none());
        assert_eq!(v["thinkingSetting"], json!("off"));
        assert_eq!(v["modelRoles"]["mode"], "auto");
        assert!((v["contextSafety"]["warnRatio"].as_f64().unwrap() - 0.8).abs() < 1e-6);
        assert_eq!(v["voice"]["style"], "pillars");
        assert_eq!(v["voice"]["sttEngine"], "parakeet");
        assert_eq!(v["voice"]["ttsEngine"], "chatterbox");
        // The load path merges migrated JSON over defaults, so partial legacy files hydrate.
        let s: AppSettings = crate::models::from_json_with_defaults(v).unwrap();
        assert_eq!(s.appearance.theme, "nord");
        assert_eq!(s.thinking_setting.as_deref(), Some("off"));
        assert!(s.voice.vad_enabled);
    }

    #[test]
    fn settings_v2_clamps_over_max_context() {
        let v = migrate(
            FileKind::Settings,
            json!({
                "schemaVersion": 2,
                "contextLength": 99_999_999,
                "thinkingSetting": "default"
            }),
            2,
        )
        .unwrap();
        assert_eq!(v["contextLength"], json!(MAX_CONTEXT_LENGTH));
        assert_eq!(v["thinkingSetting"], json!("default"));
    }

    #[test]
    fn settings_v2_preserves_explicit_thinking() {
        let v = migrate(
            FileKind::Settings,
            json!({"schemaVersion": 2, "thinkingSetting": "default"}),
            2,
        )
        .unwrap();
        assert_eq!(v["thinkingSetting"], json!("default"));
    }

    #[test]
    fn settings_v2_repairs_null_contract_sections() {
        let v = migrate(
            FileKind::Settings,
            json!({
                "schemaVersion": 2,
                "modelRoles": null,
                "contextSafety": null,
                "voice": null
            }),
            2,
        )
        .unwrap();
        assert_eq!(v["modelRoles"]["mode"], "auto");
        assert!((v["contextSafety"]["warnRatio"].as_f64().unwrap() - 0.8).abs() < 1e-6);
        assert_eq!(v["voice"]["sttEngine"], "parakeet");
        let s: AppSettings = crate::models::from_json_with_defaults(v).unwrap();
        assert!(s.model_roles.is_some() && s.context_safety.is_some());
        assert!(s.voice.vad_enabled);
    }
}
