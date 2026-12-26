//! `grep_search` (Task 2.2): gitignore-aware regex search over a tab's workspace.
//!
//! Walks with the `ignore` crate (`.gitignore`, `.git`/`node_modules` skipped, symlinks not
//! followed), searches with `grep-searcher` (binary files skipped), and opens every file
//! through the tab's [`Sandbox`] handles. Caps: [`MAX_HITS`] hits, [`MAX_FILE_BYTES`] per file,
//! [`TIME_BUDGET`] in total. Sensitive files (`.env*`, `*.pem`, ...) are never searched.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use dashmap::DashMap;
use grep_matcher::Matcher;
use grep_regex::RegexMatcherBuilder;
use grep_searcher::{
    BinaryDetection, Searcher, SearcherBuilder, Sink, SinkContext, SinkContextKind, SinkMatch,
};
use ignore::overrides::OverrideBuilder;
use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::models::GrepHit;
use crate::services::workspace::{
    Resolved, Sandbox, extra_skip_names, is_user_home, should_skip_entry_name,
};

pub const MAX_HITS: usize = 500;
pub const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
pub const TIME_BUDGET: Duration = Duration::from_secs(5);
const MAX_CONTEXT: u32 = 10;
const MAX_LINE_CHARS: usize = 500;
const MAX_PATTERN_BYTES: usize = 4_096;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct GrepOptions {
    /// File or folder (workspace-relative) to search; empty = whole workspace.
    pub path: Option<String>,
    /// Treat the pattern as plain text.
    pub literal: bool,
    /// Default false (case-insensitive).
    pub case_sensitive: bool,
    /// Gitignore-style globs the file path must match, e.g. `["*.rs", "src/**"]`.
    pub include: Vec<String>,
    /// Gitignore-style globs to exclude.
    pub exclude: Vec<String>,
    /// Lines of context before and after each hit (max 10).
    pub context_lines: u32,
    /// Hit cap (max 500).
    pub max_results: Option<u32>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GrepResult {
    pub hits: Vec<GrepHit>,
    /// The hit cap was reached.
    pub truncated: bool,
    /// The 5 s budget ran out: `hits` is partial.
    pub timed_out: bool,
    /// The search was cancelled (a newer search for the same tab, or the caller).
    pub cancelled: bool,
    pub files_searched: u32,
}

/// Cancellation flags of the running search per tab; starting a new one cancels the old.
#[derive(Default)]
pub struct GrepRegistry {
    running: DashMap<String, Arc<AtomicBool>>,
}

impl GrepRegistry {
    pub fn begin(&self, tab_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Some(old) = self.running.insert(tab_id.to_string(), flag.clone()) {
            old.store(true, Ordering::Relaxed);
        }
        flag
    }

    pub fn cancel(&self, tab_id: &str) {
        if let Some((_, f)) = self.running.remove(tab_id) {
            f.store(true, Ordering::Relaxed);
        }
    }

    pub fn end(&self, tab_id: &str, flag: &Arc<AtomicBool>) {
        self.running
            .remove_if(tab_id, |_, cur| Arc::ptr_eq(cur, flag));
    }
}

struct HitSink<'a> {
    rel: &'a str,
    matcher: &'a grep_regex::RegexMatcher,
    hits: &'a mut Vec<GrepHit>,
    first_hit: usize,
    before: Vec<String>,
    after_left: u32,
    context: u32,
    cap: usize,
    capped: bool,
    deadline: Instant,
    cancel: &'a AtomicBool,
}

fn clip(line: &[u8]) -> String {
    let s = String::from_utf8_lossy(line);
    let s = s.trim_end_matches(['\n', '\r']);
    match s.char_indices().nth(MAX_LINE_CHARS) {
        Some((i, _)) => format!("{}…", &s[..i]),
        None => s.to_string(),
    }
}

impl Sink for HitSink<'_> {
    type Error = std::io::Error;

    fn matched(&mut self, _s: &Searcher, m: &SinkMatch<'_>) -> Result<bool, Self::Error> {
        if self.hits.len() >= self.cap {
            self.capped = true;
            return Ok(false);
        }
        if self.cancel.load(Ordering::Relaxed) || Instant::now() > self.deadline {
            return Ok(false);
        }
        let bytes = m.bytes();
        let col = self.matcher.find(bytes).ok().flatten().map_or(0, |mm| {
            String::from_utf8_lossy(&bytes[..mm.start()])
                .chars()
                .count()
        });
        self.hits.push(GrepHit {
            path: self.rel.to_string(),
            line: m.line_number().unwrap_or(0).min(u32::MAX as u64) as u32,
            column: col as u32 + 1,
            text: clip(bytes),
            before: std::mem::take(&mut self.before),
            after: Vec::new(),
        });
        self.after_left = self.context;
        Ok(true)
    }

    fn context(&mut self, _s: &Searcher, c: &SinkContext<'_>) -> Result<bool, Self::Error> {
        match c.kind() {
            SinkContextKind::Before => self.before.push(clip(c.bytes())),
            SinkContextKind::After => {
                if self.after_left > 0 && self.hits.len() > self.first_hit {
                    if let Some(h) = self.hits.last_mut() {
                        h.after.push(clip(c.bytes()));
                    }
                    self.after_left -= 1;
                }
            }
            SinkContextKind::Other => {}
        }
        Ok(true)
    }

    fn context_break(&mut self, _s: &Searcher) -> Result<bool, Self::Error> {
        self.before.clear();
        Ok(true)
    }
}

/// Searches `scope` (resolved by the caller through the sandbox) for `pattern`.
pub fn grep_search(
    sb: &Sandbox,
    scope: &Resolved,
    pattern: &str,
    opts: &GrepOptions,
    cancel: &AtomicBool,
) -> Result<GrepResult, AppError> {
    if pattern.is_empty() {
        return Err(AppError::Config("search pattern is empty".into()));
    }
    if pattern.len() > MAX_PATTERN_BYTES {
        return Err(AppError::Config("search pattern is too long".into()));
    }
    let matcher = RegexMatcherBuilder::new()
        .case_insensitive(!opts.case_sensitive)
        .fixed_strings(opts.literal)
        .size_limit(1 << 20)
        .dfa_size_limit(4 << 20)
        .build(pattern)
        .map_err(|e| AppError::Config(format!("invalid regex: {e}")))?;
    let context = opts.context_lines.min(MAX_CONTEXT);
    let cap = (opts.max_results.unwrap_or(MAX_HITS as u32) as usize).clamp(1, MAX_HITS);
    let mut searcher: Searcher = SearcherBuilder::new()
        .line_number(true)
        .binary_detection(BinaryDetection::quit(0))
        .before_context(context as usize)
        .after_context(context as usize)
        .build();

    let base = scope.abs.clone();
    let skip_home = is_user_home(sb.root());
    let extra_skip = extra_skip_names(sb.root());
    let mut wb = ignore::WalkBuilder::new(&base);
    wb.hidden(false)
        .require_git(false)
        .follow_links(false)
        .parents(true)
        .filter_entry(move |e| {
            e.depth() == 0
                || !e
                    .file_name()
                    .to_str()
                    .is_some_and(|n| should_skip_entry_name(n, skip_home, &extra_skip))
        });
    if !opts.include.is_empty() || !opts.exclude.is_empty() {
        let mut ob = OverrideBuilder::new(&base);
        for g in &opts.include {
            ob.add(g)
                .map_err(|e| AppError::Config(format!("invalid glob {g:?}: {e}")))?;
        }
        for g in &opts.exclude {
            ob.add(&format!("!{g}"))
                .map_err(|e| AppError::Config(format!("invalid glob {g:?}: {e}")))?;
        }
        wb.overrides(
            ob.build()
                .map_err(|e| AppError::Config(format!("invalid glob: {e}")))?,
        );
    }

    let deadline = Instant::now() + TIME_BUDGET;
    let mut out = GrepResult::default();
    for entry in wb.build().flatten() {
        if cancel.load(Ordering::Relaxed) {
            out.cancelled = true;
            break;
        }
        if Instant::now() > deadline {
            out.timed_out = true;
            break;
        }
        if !entry.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        if entry.metadata().map_or(true, |m| m.len() > MAX_FILE_BYTES) {
            continue;
        }
        // Every file goes through the sandbox (deny list, symlink-swap and final-path checks).
        let Ok(res) = sb.resolve(
            &entry.path().to_string_lossy(),
            crate::services::workspace::Intent::Read,
        ) else {
            continue;
        };
        if res.sensitive || res.abs != entry.path() {
            continue;
        }
        let Ok(handle) = sb.open_read(&res) else {
            continue;
        };
        let file = handle.into_std();
        let rel = res
            .rel
            .as_ref()
            .unwrap_or(&res.abs)
            .to_string_lossy()
            .replace('\\', "/");
        let first_hit = out.hits.len();
        let mut sink = HitSink {
            rel: &rel,
            matcher: &matcher,
            hits: &mut out.hits,
            first_hit,
            before: Vec::new(),
            after_left: 0,
            context,
            cap,
            capped: false,
            deadline,
            cancel,
        };
        let _ = searcher.search_file(&matcher, &file, &mut sink);
        out.files_searched += 1;
        if sink.capped {
            out.truncated = true;
            break;
        }
    }
    if cancel.load(Ordering::Relaxed) {
        out.cancelled = true;
    }
    Ok(out)
}

/// Process-wide registry (one running search per tab).
pub static REGISTRY: std::sync::LazyLock<GrepRegistry> =
    std::sync::LazyLock::new(GrepRegistry::default);
