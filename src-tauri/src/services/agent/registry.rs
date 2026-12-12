//! Built-in tool registry (Task 3.1). Schemas are the frozen `TOOLS_JSON`; this maps a tool
//! name to its category and resolves the path a call would touch (through the sandbox) so the
//! policy and the approval card see the real target.

use serde_json::Value;

use crate::error::AppError;
use crate::models::ToolCategory;
use crate::services::workspace::{Intent, Sandbox};

/// Category of a built-in tool, `None` for an unknown name.
pub fn category_of(name: &str) -> Option<ToolCategory> {
    match name {
        "read_file" | "list_directory" | "grep_search" => Some(ToolCategory::Read),
        "write_file" | "edit_file" => Some(ToolCategory::Edit),
        "run_terminal_command" => Some(ToolCategory::Shell),
        _ => None,
    }
}

/// The path a call touches, after sandbox resolution.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Target {
    /// Absolute path shown on the approval card.
    pub abs: Option<String>,
    /// Workspace-relative path (`/`-separated) when inside the workspace.
    pub rel: Option<String>,
    /// `.env*`, keys, ...: always asks.
    pub sensitive: bool,
}

/// Tolerant integer argument (models often send numbers as strings).
pub fn arg_u32(args: &Value, key: &str) -> Option<u32> {
    match args.get(key)? {
        Value::Number(n) => n.as_u64().map(|v| v as u32),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

pub fn arg_str<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key).and_then(Value::as_str)
}

/// Resolves the target of `name(args)`. Errors (path escape, bad syntax) are returned to the
/// model as a tool error, never a run failure.
pub fn resolve_target(sb: &Sandbox, name: &str, args: &Value) -> Result<Target, AppError> {
    let (raw, intent) = match name {
        "read_file" => (arg_str(args, "path"), Intent::Read),
        "list_directory" => (Some(arg_str(args, "path").unwrap_or("")), Intent::List),
        "grep_search" => (Some(arg_str(args, "path").unwrap_or("")), Intent::List),
        "run_terminal_command" => (Some(arg_str(args, "cwd").unwrap_or("")), Intent::List),
        "write_file" | "edit_file" => (arg_str(args, "path"), Intent::Create),
        _ => return Ok(Target::default()),
    };
    let raw = raw.ok_or_else(|| AppError::Config("missing required argument `path`".into()))?;
    let mut r = sb.resolve(raw, intent)?;
    if matches!(intent, Intent::Create) && r.abs.exists() {
        r = sb.resolve(raw, Intent::Write)?;
    }
    Ok(Target {
        abs: Some(r.abs.to_string_lossy().into_owned()),
        rel: r.rel.map(|p| p.to_string_lossy().replace('\\', "/")),
        sensitive: r.sensitive,
    })
}
