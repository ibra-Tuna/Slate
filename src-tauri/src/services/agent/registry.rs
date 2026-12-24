//! Built-in tool registry (Task 3.1). Schemas are the frozen `TOOLS_JSON`; this maps a tool
//! name to its category and resolves the path a call would touch (through the sandbox) so the
//! policy and the approval card see the real target.

use serde_json::Value;

use std::path::Path;

use crate::error::AppError;
use crate::models::ToolCategory;
use crate::services::agent::tools::{shell, system};
use crate::services::workspace::{Intent, Sandbox};

/// Category of a built-in tool, `None` for an unknown name.
pub fn category_of(name: &str) -> Option<ToolCategory> {
    match name {
        "read_file" | "list_directory" | "grep_search" => Some(ToolCategory::Read),
        "write_file" | "edit_file" => Some(ToolCategory::Edit),
        "run_terminal_command" => Some(ToolCategory::Shell),
        "create_folder" | "open_app" | "open_path" | "run_shell" => Some(ToolCategory::System),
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
    /// Resolved command line shown on the approval card (open_app executable + args, shell
    /// program + command).
    pub argv: Option<Vec<String>>,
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

/// String-array argument (e.g. argv / args); tolerant of a single string.
pub fn arg_str_vec(args: &Value, key: &str) -> Vec<String> {
    match args.get(key) {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect(),
        Some(Value::String(s)) if !s.trim().is_empty() => vec![s.clone()],
        _ => Vec::new(),
    }
}

/// Resolves the target of `name(args)`. Errors (path escape, bad syntax) are returned to the
/// model as a tool error, never a run failure.
pub fn resolve_target(
    sb: &Sandbox,
    workspace_root: Option<&Path>,
    name: &str,
    args: &Value,
) -> Result<Target, AppError> {
    // OS actions are validated by their own policy/executor (home folders + workspace), not by
    // the workspace-relative sandbox resolver. Approval cards always show the resolved absolute
    // target (and argv for apps/shell).
    match name {
        "create_folder" | "open_path" => {
            let raw = arg_str(args, "path").unwrap_or("").trim();
            if raw.is_empty() {
                return Err(AppError::Config("missing required argument `path`".into()));
            }
            let abs = system::resolve_allowed(raw, workspace_root)?;
            return Ok(Target {
                abs: Some(abs.to_string_lossy().into_owned()),
                rel: None,
                sensitive: false,
                argv: None,
            });
        }
        "open_app" => {
            let app = arg_str(args, "app").unwrap_or("").trim();
            if app.is_empty() {
                return Err(AppError::Config("missing required argument `app`".into()));
            }
            let extra = arg_str_vec(args, "args");
            match system::resolve_open_app_target(app, workspace_root) {
                Ok(system::OpenAppTarget::Exe(exe)) => {
                    let mut argv = vec![exe.to_string_lossy().into_owned()];
                    argv.extend(extra.iter().cloned());
                    return Ok(Target {
                        abs: Some(exe.to_string_lossy().into_owned()),
                        rel: None,
                        sensitive: false,
                        argv: Some(argv),
                    });
                }
                Ok(system::OpenAppTarget::Path(abs)) => {
                    return Ok(Target {
                        abs: Some(abs.to_string_lossy().into_owned()),
                        rel: None,
                        sensitive: false,
                        argv: None,
                    });
                }
                Err(e) => return Err(e),
            }
        }
        "run_shell" => {
            let cwd = system::resolve_cwd(arg_str(args, "cwd"), workspace_root)?;
            let command = arg_str(args, "command").unwrap_or("").trim();
            let shell_program = shell::select_shell_program();
            let mut argv = vec![shell_program];
            if cfg!(windows) {
                argv.extend(
                    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"]
                        .iter()
                        .map(|s| s.to_string()),
                );
            } else {
                argv.push("-c".to_string());
            }
            argv.push(command.to_string());
            return Ok(Target {
                abs: Some(cwd.to_string_lossy().into_owned()),
                rel: None,
                sensitive: false,
                argv: Some(argv),
            });
        }
        _ => {}
    }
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
        argv: None,
    })
}
