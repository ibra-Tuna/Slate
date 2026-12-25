//! Filesystem built-ins: `read_file`, `list_directory`, `grep_search`, `write_file`,
//! `edit_file`. All paths go through the tab's `Sandbox`; writes go through `SnapshotStore`
//! (pre-edit snapshot + change record).

use std::fmt::Write as _;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use serde_json::Value;

use super::ToolOutput;
use crate::error::AppError;
use crate::models::FileNode;
use crate::services::agent::registry::{arg_str, arg_u32};
use crate::services::grep::{GrepOptions, grep_search};
use crate::services::snapshots::{ChangeCtx, SnapshotStore};
use crate::services::workspace::{Intent, Sandbox, list_directory, read_text_file};

fn required<'a>(args: &'a Value, key: &str) -> Result<&'a str, AppError> {
    arg_str(args, key).ok_or_else(|| AppError::Config(format!("missing required argument `{key}`")))
}

fn fail(e: AppError) -> ToolOutput {
    ToolOutput::error(format!("{}: {}", e.kind(), e.message()))
}

pub fn read_file(sb: &Sandbox, args: &Value) -> ToolOutput {
    let run = || -> Result<ToolOutput, AppError> {
        let res = sb.resolve(required(args, "path")?, Intent::Read)?;
        let r = read_text_file(
            sb,
            &res,
            arg_u32(args, "start_line"),
            arg_u32(args, "end_line"),
        )?;
        if r.binary {
            return Ok(ToolOutput::error(format!("{} is a binary file", r.path)));
        }
        let mut out = String::new();
        for (i, line) in r.content.split_inclusive('\n').enumerate() {
            let _ = write!(out, "{:>5}  {}", r.start_line as usize + i, line);
        }
        if r.truncated {
            let _ = write!(
                out,
                "\n[showing from line {} of {}; request a line range for the rest]",
                r.start_line, r.total_lines
            );
        }
        Ok(ToolOutput::ok(out))
    };
    run().unwrap_or_else(fail)
}

fn render_tree(nodes: &[FileNode], depth: usize, out: &mut String) {
    for n in nodes {
        let _ = writeln!(
            out,
            "{}{}{}",
            "  ".repeat(depth),
            n.name,
            if n.is_dir { "/" } else { "" }
        );
        if let Some(c) = &n.children {
            render_tree(c, depth + 1, out);
        }
    }
}

pub fn list_dir(sb: &Sandbox, args: &Value) -> ToolOutput {
    let run = || -> Result<ToolOutput, AppError> {
        let dir = sb.resolve(arg_str(args, "path").unwrap_or(""), Intent::List)?;
        let depth = arg_u32(args, "depth").unwrap_or(1).clamp(1, 4);
        let listing = list_directory(sb, &dir, depth)?;
        let mut out = String::new();
        render_tree(&listing.entries, 0, &mut out);
        if out.is_empty() {
            out.push_str("(empty directory)");
        }
        if listing.truncated {
            // SPEED-8: tell the model the listing is incomplete.
            let _ = write!(
                out,
                "\n[only the first {} entries are shown; the listing is incomplete]",
                listing.limit
            );
        }
        Ok(ToolOutput::ok(out))
    };
    run().unwrap_or_else(fail)
}

pub fn grep(sb: &Sandbox, args: &Value, cancel: &AtomicBool) -> ToolOutput {
    let run = || -> Result<ToolOutput, AppError> {
        let query = required(args, "query")?;
        let opts = GrepOptions {
            path: arg_str(args, "path").map(str::to_string),
            max_results: Some(100),
            ..GrepOptions::default()
        };
        let scope = sb.resolve(opts.path.as_deref().unwrap_or(""), Intent::List)?;
        let res = grep_search(sb, &scope, query, &opts, cancel)?;
        let mut out = String::new();
        for h in &res.hits {
            let _ = writeln!(out, "{}:{}: {}", h.path, h.line, h.text);
        }
        if out.is_empty() {
            out.push_str("no matches");
        }
        if res.truncated || res.timed_out {
            out.push_str("\n[results are partial; narrow the query or path]");
        }
        Ok(ToolOutput::ok(out))
    };
    run().unwrap_or_else(fail)
}

pub fn write_file(
    sb: &Sandbox,
    snaps: &Arc<SnapshotStore>,
    ctx: &ChangeCtx,
    args: &Value,
) -> ToolOutput {
    let run = || -> Result<ToolOutput, AppError> {
        let path = required(args, "path")?;
        let content = required(args, "content")?;
        let rec = snaps.apply_write(sb, ctx, path, content.as_bytes())?;
        let mut out = ToolOutput::ok(format!("wrote {} ({} bytes)", rec.file_path, content.len()));
        out.change = Some(rec);
        Ok(out)
    };
    run().unwrap_or_else(fail)
}

pub fn edit_file(
    sb: &Sandbox,
    snaps: &Arc<SnapshotStore>,
    ctx: &ChangeCtx,
    args: &Value,
) -> ToolOutput {
    let run = || -> Result<ToolOutput, AppError> {
        let path = required(args, "path")?;
        let old = required(args, "old_string")?;
        let new = required(args, "new_string")?;
        let rec = snaps.apply_edit(sb, ctx, path, old, new)?;
        let mut out = ToolOutput::ok(format!("edited {}", rec.file_path));
        out.change = Some(rec);
        Ok(out)
    };
    run().unwrap_or_else(fail)
}
