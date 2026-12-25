//! Custom branded Win32 installer window for `SlateSetup.exe`.
//!
//! The visual design follows `ref/Slate Setup.html` (Slate monochrome tokens, 720px
//! card, unified header with pixel wordmark, dependency card, install location card,
//! footer progress panel) rendered with GDI+ so it works before WebView2 exists.

mod draw;
mod layout;
mod util;

use std::path::{Path, PathBuf};
use std::ptr::null_mut;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Instant;

use windows::Win32::Foundation::{HANDLE, HGLOBAL, HINSTANCE, HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::{
    DWM_WINDOW_CORNER_PREFERENCE, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
    DwmSetWindowAttribute,
};
use windows::Win32::Graphics::Gdi::{
    BeginPaint, BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject,
    EndPaint, HBRUSH, HGDIOBJ, InvalidateRect, PAINTSTRUCT, SRCCOPY, SelectObject,
};
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
    CoTaskMemFree, IBindCtx,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, OpenClipboard, SetClipboardData,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock};
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, GetDpiForSystem, SetProcessDpiAwarenessContext,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetKeyState, ReleaseCapture, SetCapture, TME_LEAVE, TRACKMOUSEEVENT, TrackMouseEvent, VK_A,
    VK_BACK, VK_C, VK_CONTROL, VK_DELETE, VK_DOWN, VK_END, VK_ESCAPE, VK_HOME, VK_LEFT, VK_RETURN,
    VK_RIGHT, VK_SHIFT, VK_SPACE, VK_TAB, VK_UP, VK_V, VK_X,
};
use windows::Win32::UI::Shell::{
    FOS_FORCEFILESYSTEM, FOS_PATHMUSTEXIST, FOS_PICKFOLDERS, FileOpenDialog, IFileOpenDialog,
    IShellItem, SHCreateItemFromParsingName, SIGDN_FILESYSPATH,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CREATESTRUCTW, CS_HREDRAW, CS_VREDRAW, CreateWindowExW, DefWindowProcW, DestroyWindow,
    DispatchMessageW, GWLP_USERDATA, GetClientRect, GetMessageW, GetSystemMetrics,
    GetWindowLongPtrW, HCURSOR, HICON, HTCAPTION, ICON_BIG, ICON_SMALL, IDC_ARROW, IDC_HAND,
    IDC_IBEAM, IDI_APPLICATION, IDYES, IMAGE_ICON, LR_DEFAULTCOLOR, LoadCursorW, LoadIconW,
    LoadImageW, MB_DEFBUTTON2, MB_ICONWARNING, MB_YESNO, MSG, MessageBoxW, PostMessageW,
    PostQuitMessage, RegisterClassExW, SM_CXICON, SM_CXSCREEN, SM_CXSMICON, SM_CYICON, SM_CYSCREEN,
    SM_CYSMICON, SW_MINIMIZE, SW_SHOW, SendMessageW, SetCursor, SetForegroundWindow, SetTimer,
    SetWindowLongPtrW, ShowWindow, TranslateMessage, WM_CHAR, WM_CLOSE, WM_DESTROY,
    WM_ENTERSIZEMOVE, WM_ERASEBKGND, WM_EXITSIZEMOVE, WM_KEYDOWN, WM_LBUTTONDOWN, WM_LBUTTONUP,
    WM_MOUSEMOVE, WM_NCCREATE, WM_NCDESTROY, WM_NCLBUTTONDOWN, WM_PAINT, WM_SETCURSOR, WM_SETICON,
    WM_TIMER, WNDCLASSEXW, WS_EX_APPWINDOW, WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU,
};
use windows::core::PCWSTR;

use crate::canvas::Canvas;
use crate::cli::{Command, Options};
use crate::detect::{
    OllamaStatus, WebView2Status, detect_ollama, detect_webview2, installed_info, is_file_in_use,
};
use crate::envsetup::install_webview2;
use crate::install::{
    INSTALL_CANCELLED, InstallOptions, InstallOutcome, UninstallOptions, UninstallOutcome,
    check_install_target, install_cancellable, uninstall,
};
use crate::log::log;
use crate::paths::{APP_EXE, default_install_dir, resolve_destination, validate_install_dir};
use crate::payload::{PAYLOAD, VERSION};
use layout::{Elem, Layout};

const WM_APP_WAKE: u32 = 0x8000 + 1;
const WM_MOUSELEAVE: u32 = 675;
const TIMER_ID: usize = 1;
const CF_UNICODETEXT: u32 = 13;
const MAX_PATH_CHARS: usize = 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Install,
    Uninstall,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Checking,
    Idle,
    Installing,
    Done,
}

enum Event {
    Detection {
        generation: u64,
        webview: WebView2Status,
        ollama: OllamaStatus,
    },
    Progress {
        fraction: f32,
        label: String,
        step: usize,
        total: usize,
    },
    InstallDone(Result<Box<InstallOutcome>, String>),
    InstallCancelled,
    UninstallDone(Result<Box<UninstallOutcome>, String>),
}

#[derive(Default)]
struct Gate {
    cancel_requested: bool,
    commit_started: bool,
}

struct Shared {
    events: Mutex<Vec<Event>>,
    /// CODE-35: race-free cancel/commit gate. Cancel is accepted only until the worker
    /// commits to replacing files; after that the Cancel button is disabled.
    gate: Mutex<Gate>,
    generation: AtomicU64,
}

impl Shared {
    fn new() -> Self {
        Self {
            events: Mutex::new(Vec::new()),
            gate: Mutex::new(Gate::default()),
            generation: AtomicU64::new(0),
        }
    }

    fn request_cancel(&self) -> bool {
        let mut gate = self.gate.lock().unwrap_or_else(|p| p.into_inner());
        if gate.commit_started {
            false
        } else {
            gate.cancel_requested = true;
            true
        }
    }

    fn is_cancelled(&self) -> bool {
        self.gate
            .lock()
            .map(|g| g.cancel_requested)
            .unwrap_or(false)
    }

    fn commit_started(&self) -> bool {
        self.gate.lock().map(|g| g.commit_started).unwrap_or(false)
    }

    /// Closes the cancel window. Returns false when a cancel was already requested.
    fn begin_commit(&self) -> bool {
        let mut gate = self.gate.lock().unwrap_or_else(|p| p.into_inner());
        if gate.cancel_requested {
            false
        } else {
            gate.commit_started = true;
            true
        }
    }

    fn reset_gate(&self) {
        let mut gate = self.gate.lock().unwrap_or_else(|p| p.into_inner());
        *gate = Gate::default();
    }

    fn push(&self, event: Event) {
        if let Ok(mut queue) = self.events.lock() {
            queue.push(event);
        }
    }

    fn drain(&self) -> Vec<Event> {
        self.events
            .lock()
            .map(|mut queue| std::mem::take(&mut *queue))
            .unwrap_or_default()
    }
}

pub struct App {
    mode: Mode,
    phase: Phase,
    checking: bool,
    has_detection: bool,
    webview: WebView2Status,
    ollama: OllamaStatus,
    hover: Option<Elem>,
    focused: Option<Elem>,
    focus_visible: bool,
    desktop_shortcut: bool,
    start_menu_shortcut: bool,
    launch: bool,
    purge_data: bool,
    path_chars: Vec<char>,
    path_caret: usize,
    sel_anchor: Option<usize>,
    path_scroll: f32,
    path_prefix: Vec<f32>,
    path_prefix_dirty: bool,
    dragging: bool,
    suspend_paint: bool,
    mouse_tracked: bool,
    progress_visible: bool,
    progress_anim: f32,
    progress_from: f32,
    progress_target: f32,
    progress_t0: Instant,
    progress_label: String,
    progress_step: usize,
    progress_steps: usize,
    cancel_pending: bool,
    error: Option<String>,
    layout: Option<Layout>,
    opts: Options,
    shared: Arc<Shared>,
    current_generation: u64,
    start: Instant,
    last_tick: Instant,
    scale: f32,
    hwnd: HWND,
    hwnd_raw: isize,
    cursor_arrow: HCURSOR,
    cursor_hand: HCURSOR,
    cursor_ibeam: HCURSOR,
}

impl App {
    fn new(
        opts: Options,
        mode: Mode,
        initial_dir: PathBuf,
        scale: f32,
        cursor_arrow: HCURSOR,
        cursor_hand: HCURSOR,
        cursor_ibeam: HCURSOR,
    ) -> Self {
        let initial = initial_dir.to_string_lossy().to_string();
        let path_chars: Vec<char> = initial.chars().collect();
        let path_caret = path_chars.len();
        let desktop_shortcut = opts.desktop_shortcut;
        let start_menu_shortcut = opts.start_menu_shortcut;
        let launch = opts.launch;
        let purge_data = opts.purge_data;
        let now = Instant::now();
        Self {
            mode,
            phase: Phase::Checking,
            checking: true,
            has_detection: false,
            webview: WebView2Status::default(),
            ollama: OllamaStatus::default(),
            hover: None,
            focused: None,
            focus_visible: false,
            desktop_shortcut,
            start_menu_shortcut,
            launch,
            purge_data,
            path_chars,
            path_caret,
            sel_anchor: None,
            path_scroll: 0.0,
            path_prefix: Vec::new(),
            path_prefix_dirty: true,
            dragging: false,
            suspend_paint: false,
            mouse_tracked: false,
            progress_visible: false,
            progress_anim: 0.0,
            progress_from: 0.0,
            progress_target: 0.0,
            progress_t0: now,
            progress_label: String::new(),
            progress_step: 0,
            progress_steps: 0,
            cancel_pending: false,
            error: None,
            layout: None,
            opts,
            shared: Arc::new(Shared::new()),
            current_generation: 0,
            start: now,
            last_tick: now,
            scale,
            hwnd: HWND(null_mut()),
            hwnd_raw: 0,
            cursor_arrow,
            cursor_hand,
            cursor_ibeam,
        }
    }

    fn form_locked(&self) -> bool {
        matches!(self.phase, Phase::Installing | Phase::Done)
    }

    fn path_string(&self) -> String {
        self.path_chars.iter().collect()
    }

    fn selection(&self) -> Option<(usize, usize)> {
        let anchor = self.sel_anchor?;
        let (a, b) = (anchor.min(self.path_caret), anchor.max(self.path_caret));
        if a < b { Some((a, b)) } else { None }
    }

    fn progress_display(&self, now: Instant) -> f32 {
        let t = now
            .saturating_duration_since(self.progress_t0)
            .as_secs_f32()
            / 0.3;
        util::lerp(
            self.progress_from,
            self.progress_target,
            util::ease_out(util::clamp01(t)),
        )
    }

    fn set_progress(
        &mut self,
        fraction: f32,
        label: &str,
        step: usize,
        total: usize,
        now: Instant,
    ) {
        let current = self.progress_display(now);
        self.progress_from = current;
        self.progress_target = util::clamp01(fraction);
        self.progress_t0 = now;
        self.progress_label = label.to_string();
        self.progress_step = step;
        self.progress_steps = total;
    }

    fn reset_progress(&mut self, now: Instant) {
        self.progress_visible = false;
        let current = self.progress_display(now);
        self.progress_from = current;
        self.progress_target = 0.0;
        self.progress_t0 = now;
        self.progress_label.clear();
        self.progress_step = 0;
        self.progress_steps = 0;
    }

    fn invalidate(&self) {
        if !self.hwnd.0.is_null() {
            unsafe {
                let _ = InvalidateRect(Some(self.hwnd), None, false);
            }
        }
    }

    fn set_error(&mut self, message: impl Into<String>) {
        self.error = Some(message.into());
        self.invalidate();
    }

    fn clear_error(&mut self) {
        self.error = None;
    }

    fn bump_generation(&self) -> u64 {
        self.shared.generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    fn spawn_detection(&mut self) {
        let generation = self.bump_generation();
        self.current_generation = generation;
        let shared = Arc::clone(&self.shared);
        let raw = self.hwnd_raw;
        thread::spawn(move || {
            let webview = detect_webview2();
            let ollama = detect_ollama();
            shared.push(Event::Detection {
                generation,
                webview,
                ollama,
            });
            wake_window(raw);
        });
    }

    fn begin_initial_detection(&mut self) {
        self.checking = true;
        self.has_detection = false;
        self.phase = Phase::Checking;
        self.spawn_detection();
    }

    fn start_recheck(&mut self) {
        if self.checking || self.form_locked() {
            return;
        }
        self.checking = true;
        self.has_detection = false;
        self.phase = Phase::Checking;
        self.error = None;
        self.spawn_detection();
        self.invalidate();
    }

    fn elem_enabled(&self, elem: Elem) -> bool {
        let locked = self.form_locked();
        match elem {
            Elem::Minimize | Elem::Close => true,
            Elem::Recheck => !self.checking && !locked,
            Elem::Path | Elem::Folder => self.mode == Mode::Install && !locked,
            Elem::CheckDesktop | Elem::CheckStart | Elem::CheckLaunch => {
                self.mode == Mode::Install && !locked
            }
            Elem::CheckPurge => self.mode == Mode::Uninstall && !locked,
            Elem::Secondary => {
                if self.mode == Mode::Install
                    && self.phase == Phase::Installing
                    && self.shared.commit_started()
                {
                    false
                } else {
                    self.phase != Phase::Done
                        && !self.cancel_pending
                        && !(self.mode == Mode::Uninstall && self.phase == Phase::Installing)
                }
            }
            Elem::Primary => !self.cancel_pending && self.phase != Phase::Installing,
        }
    }

    fn focus_order(&self) -> Vec<Elem> {
        let mut order = Vec::new();
        let mut push = |elem: Elem| {
            if self.elem_enabled(elem) {
                order.push(elem);
            }
        };
        push(Elem::Recheck);
        if self.mode == Mode::Install {
            push(Elem::Path);
            push(Elem::Folder);
            push(Elem::CheckDesktop);
            push(Elem::CheckStart);
            push(Elem::CheckLaunch);
        } else {
            push(Elem::CheckPurge);
        }
        push(Elem::Secondary);
        push(Elem::Primary);
        order
    }

    fn cycle_focus(&mut self, backwards: bool) {
        let order = self.focus_order();
        if order.is_empty() {
            self.focused = None;
            return;
        }
        let index = self
            .focused
            .and_then(|focused| order.iter().position(|&elem| elem == focused));
        let next = match index {
            Some(i) if backwards => (i + order.len() - 1) % order.len(),
            Some(i) => (i + 1) % order.len(),
            None if backwards => order.len() - 1,
            None => 0,
        };
        self.focused = Some(order[next]);
        self.focus_visible = true;
        if self.focused != Some(Elem::Path) {
            self.dragging = false;
            self.sel_anchor = None;
        }
        self.invalidate();
    }

    fn set_path(&mut self, path: &str) {
        self.path_chars = path.chars().take(MAX_PATH_CHARS).collect();
        self.path_caret = self.path_chars.len();
        self.sel_anchor = None;
        self.path_scroll = 0.0;
        self.path_prefix_dirty = true;
        self.dragging = false;
        self.clear_error();
    }

    fn browse_folder(&mut self) {
        if self.mode != Mode::Install || self.form_locked() {
            return;
        }
        let current = self.path_string();
        self.suspend_paint = true;
        let picked = pick_folder(self.hwnd, &current);
        self.suspend_paint = false;
        if let Some(folder) = picked {
            // CODE-37: picked folders get a "Slate" subfolder unless already named Slate.
            let dest = resolve_destination(&folder);
            self.set_path(&dest.to_string_lossy());
            self.focused = Some(Elem::Path);
            self.focus_visible = false;
            self.invalidate();
        }
    }

    fn toggle(&mut self, elem: Elem) {
        if !self.elem_enabled(elem) {
            return;
        }
        match elem {
            Elem::CheckDesktop => self.desktop_shortcut = !self.desktop_shortcut,
            Elem::CheckStart => self.start_menu_shortcut = !self.start_menu_shortcut,
            Elem::CheckLaunch => self.launch = !self.launch,
            Elem::CheckPurge => self.purge_data = !self.purge_data,
            _ => return,
        }
        self.clear_error();
        self.invalidate();
    }

    fn on_primary(&mut self) {
        match self.phase {
            Phase::Installing => {}
            Phase::Done => self.request_close(),
            Phase::Checking | Phase::Idle => match self.mode {
                Mode::Install => self.start_install(),
                Mode::Uninstall => self.start_uninstall(),
            },
        }
    }

    fn on_secondary(&mut self) {
        match self.phase {
            Phase::Installing => {
                // CODE-35: once install has started replacing files, Cancel is disabled.
                if self.mode == Mode::Install && !self.cancel_pending {
                    if self.shared.request_cancel() {
                        self.cancel_pending = true;
                    } else {
                        self.set_error("Installation has started and can no longer be cancelled.");
                    }
                    self.invalidate();
                }
            }
            Phase::Checking | Phase::Idle => self.request_close(),
            Phase::Done => {}
        }
    }

    fn focus_path_for_error(&mut self, message: String) {
        self.focused = Some(Elem::Path);
        self.focus_visible = false;
        self.sel_anchor = Some(0);
        self.path_caret = self.path_chars.len();
        log(&format!("Install location rejected: {message}"));
        self.set_error(message);
    }

    fn start_install(&mut self) {
        if self.phase == Phase::Installing {
            return;
        }
        let text = self.path_string();
        let trimmed = text.trim().to_string();
        if trimmed.is_empty() {
            self.focus_path_for_error("Enter an install location first.".to_string());
            return;
        }
        let dir = PathBuf::from(&trimmed);
        if let Err(err) = validate_install_dir(&dir) {
            self.focus_path_for_error(err);
            return;
        }
        if let Err(err) = check_install_target(&dir) {
            self.focus_path_for_error(err);
            return;
        }
        if is_file_in_use(&dir.join(APP_EXE))
            || is_file_in_use(&dir.join(crate::paths::DIRECTML_DLL))
            || is_file_in_use(&dir.join(crate::paths::UNINSTALLER_EXE))
        {
            let msg = "Slate is currently running. Close Slate and try again.";
            log(&format!("Install failed: {msg}"));
            self.set_error(msg);
            return;
        }
        if !crate::payload::payload_valid() {
            let msg = "This SlateSetup.exe was built without the Slate app payload. Build it with `npm run installer:build`.";
            log(&format!("Install failed: {msg}"));
            self.set_error(msg);
            return;
        }
        if !crate::payload::directml_valid() {
            let msg = "This SlateSetup.exe was built without the DirectML runtime (DirectML.dll) required by local ONNX voice. Build it with `npm run installer:build`.";
            log(&format!("Install failed: {msg}"));
            self.set_error(msg);
            return;
        }
        let now = Instant::now();
        self.error = None;
        self.phase = Phase::Installing;
        self.cancel_pending = false;
        self.shared.reset_gate();
        self.progress_visible = true;
        self.progress_label = "Preparing install…".to_string();
        self.progress_step = 1;
        self.progress_steps = 5;
        self.progress_from = 0.0;
        self.progress_target = 0.0;
        self.progress_t0 = now;
        self.spawn_install(dir);
        self.invalidate();
    }

    fn start_uninstall(&mut self) {
        let now = Instant::now();
        self.error = None;
        self.phase = Phase::Installing;
        self.cancel_pending = false;
        self.shared.reset_gate();
        self.progress_visible = true;
        self.progress_label = "Preparing uninstall…".to_string();
        self.progress_step = 1;
        self.progress_steps = 4;
        self.progress_from = 0.0;
        self.progress_target = 0.0;
        self.progress_t0 = now;
        self.spawn_uninstall();
        self.invalidate();
    }

    fn spawn_install(&mut self, dir: PathBuf) {
        let shared = Arc::clone(&self.shared);
        let raw = self.hwnd_raw;
        let opts = self.opts.clone();
        let desktop_shortcut = self.desktop_shortcut;
        let start_menu_shortcut = self.start_menu_shortcut;
        let launch = self.launch;
        thread::spawn(move || {
            let sh: &Shared = &shared;
            let emit = |event: Event| {
                sh.push(event);
                wake_window(raw);
            };
            if sh.is_cancelled() {
                emit(Event::InstallCancelled);
                return;
            }
            let want_webview2 = opts.install_webview2.unwrap_or(true);
            if want_webview2 && !detect_webview2().installed {
                emit(Event::Progress {
                    fraction: 0.01,
                    label: "Installing WebView2 Runtime…".to_string(),
                    step: 1,
                    total: 5,
                });
                let result = install_webview2(&opts.webview2_url, &|message: String| {
                    let pct = parse_percent(&message).unwrap_or(0.0);
                    let fraction = 0.01 + 0.07 * pct;
                    let label = if message.starts_with("Downloading") {
                        format!("WebView2: {message}")
                    } else {
                        message
                    };
                    emit(Event::Progress {
                        fraction,
                        label,
                        step: 1,
                        total: 5,
                    });
                });
                if let Err(err) = result {
                    emit(Event::InstallDone(Err(err)));
                    return;
                }
                if sh.is_cancelled() {
                    emit(Event::InstallCancelled);
                    return;
                }
            }
            // CODE-35: close the cancel window before install touches any file. If a
            // cancel arrived first, stop here without changing anything.
            if !sh.begin_commit() {
                emit(Event::InstallCancelled);
                return;
            }
            let iopts = InstallOptions {
                dir: dir.clone(),
                desktop_shortcut,
                start_menu_shortcut,
                launch,
            };
            let report = |fraction: f32, label: &str| {
                let global = util::install_global_progress(fraction);
                let step = util::install_step(fraction) as usize;
                let label = if label == "Done" {
                    "Finishing up…".to_string()
                } else {
                    label.to_string()
                };
                emit(Event::Progress {
                    fraction: global,
                    label,
                    step,
                    total: 5,
                });
            };
            let cancel_probe = Arc::clone(&shared);
            match install_cancellable(PAYLOAD, VERSION, &iopts, &report, &|| {
                cancel_probe.is_cancelled()
            }) {
                Ok(outcome) => {
                    if sh.is_cancelled() && outcome.was_existing {
                        // CODE-35: never uninstall a Slate that existed before this update;
                        // report the update as finished instead.
                        log(
                            "Cancel arrived after an update completed; keeping the existing Slate install",
                        );
                        emit(Event::InstallDone(Ok(Box::new(outcome))));
                    } else if sh.is_cancelled() {
                        let rollback = UninstallOptions {
                            dir: Some(dir),
                            purge_data: false,
                        };
                        match uninstall(&rollback, &|_, _| {}) {
                            Ok(_) => emit(Event::InstallCancelled),
                            Err(err) => emit(Event::InstallDone(Err(format!(
                                "Install was cancelled, but the partial install could not be removed ({err}). Remove Slate from Windows Settings > Apps or run the installer again."
                            )))),
                        }
                    } else {
                        emit(Event::InstallDone(Ok(Box::new(outcome))));
                    }
                }
                Err(err) if err == INSTALL_CANCELLED => emit(Event::InstallCancelled),
                Err(err) => emit(Event::InstallDone(Err(err))),
            }
        });
    }

    fn spawn_uninstall(&mut self) {
        let shared = Arc::clone(&self.shared);
        let raw = self.hwnd_raw;
        let path = self.path_string();
        let dir = if path.trim().is_empty() {
            self.opts.dir.clone()
        } else {
            Some(PathBuf::from(path.trim()))
        };
        let purge_data = self.purge_data;
        thread::spawn(move || {
            let sh: &Shared = &shared;
            let emit = |event: Event| {
                sh.push(event);
                wake_window(raw);
            };
            let uopts = UninstallOptions { dir, purge_data };
            let report = |fraction: f32, label: &str| {
                let step = util::uninstall_step(fraction) as usize;
                let label = if label == "Done" {
                    "Finishing up…".to_string()
                } else {
                    label.to_string()
                };
                emit(Event::Progress {
                    fraction: util::clamp01(fraction),
                    label,
                    step,
                    total: 4,
                });
            };
            match uninstall(&uopts, &report) {
                Ok(outcome) => emit(Event::UninstallDone(Ok(Box::new(outcome)))),
                Err(err) => emit(Event::UninstallDone(Err(err))),
            }
        });
    }

    fn handle_events(&mut self, now: Instant) {
        let events = self.shared.drain();
        for event in events {
            match event {
                Event::Detection {
                    generation,
                    webview,
                    ollama,
                } => {
                    if generation != self.current_generation {
                        continue;
                    }
                    self.webview = webview;
                    self.ollama = ollama;
                    self.has_detection = true;
                    self.checking = false;
                    if self.phase == Phase::Checking {
                        self.phase = Phase::Idle;
                    }
                    self.invalidate();
                }
                Event::Progress {
                    fraction,
                    label,
                    step,
                    total,
                } => {
                    if self.phase == Phase::Installing {
                        self.set_progress(fraction, &label, step, total, now);
                    }
                }
                Event::InstallDone(result) => {
                    self.cancel_pending = false;
                    match result {
                        Ok(outcome) => {
                            self.error = if outcome.warnings.is_empty() {
                                None
                            } else {
                                Some(format!("Warning: {}", outcome.warnings.join(" ")))
                            };
                            self.phase = Phase::Done;
                            self.progress_visible = true;
                            let label = if outcome.launched {
                                format!("Slate {} installed. Launching...", VERSION)
                            } else {
                                format!("Slate {} installed successfully.", VERSION)
                            };
                            self.set_progress(1.0, &label, 5, 5, now);
                        }
                        Err(err) => {
                            self.phase = Phase::Idle;
                            self.reset_progress(now);
                            log(&format!("Install failed: {err}"));
                            self.error = Some(format!("Install failed: {err}"));
                        }
                    }
                    self.invalidate();
                }
                Event::InstallCancelled => {
                    self.cancel_pending = false;
                    self.phase = Phase::Idle;
                    self.error = None;
                    self.shared.reset_gate();
                    self.reset_progress(now);
                    log("Install cancelled by user");
                    self.invalidate();
                }
                Event::UninstallDone(result) => {
                    match result {
                        Ok(outcome) => {
                            // DATA-4: surface any warning (for example a saved API key that
                            // could not be deleted) on the final page.
                            self.error = if outcome.warnings.is_empty() {
                                None
                            } else {
                                Some(format!("Warning: {}", outcome.warnings.join(" ")))
                            };
                            self.phase = Phase::Done;
                            self.progress_visible = true;
                            let label = if outcome.was_installed {
                                "Slate has been uninstalled."
                            } else {
                                "Slate is not installed for this user."
                            };
                            self.set_progress(1.0, label, 4, 4, now);
                            log(&format!(
                                "Uninstall finished in UI: was_installed={} removed_dir={} purged_data={} removed_credentials={}",
                                outcome.was_installed,
                                outcome.removed_dir,
                                outcome.purged_data,
                                outcome.removed_credentials
                            ));
                        }
                        Err(err) => {
                            self.phase = Phase::Idle;
                            self.reset_progress(now);
                            log(&format!("Uninstall failed: {err}"));
                            self.error = Some(format!("Uninstall failed: {err}"));
                        }
                    }
                    self.invalidate();
                }
            }
        }
    }

    fn tick(&mut self) {
        let now = Instant::now();
        let dt = now
            .saturating_duration_since(self.last_tick)
            .as_secs_f32()
            .min(0.1);
        self.last_tick = now;
        let target = if self.progress_visible { 1.0 } else { 0.0 };
        let step = (dt / 0.16).clamp(0.0, 1.0);
        if self.progress_anim < target {
            self.progress_anim = (self.progress_anim + step).min(target);
        } else if self.progress_anim > target {
            self.progress_anim = (self.progress_anim - step).max(target);
        }
        self.handle_events(now);
        if !self.suspend_paint {
            self.invalidate();
        }
    }

    fn on_wake(&mut self) {
        let now = Instant::now();
        self.handle_events(now);
        self.invalidate();
    }

    fn on_destroy(&mut self) {
        unsafe {
            let _ = windows::Win32::UI::WindowsAndMessaging::KillTimer(Some(self.hwnd), TIMER_ID);
            PostQuitMessage(0);
        }
    }

    fn request_close(&mut self) {
        if self.phase == Phase::Installing {
            let message = match self.mode {
                Mode::Install => "Installation in progress. Wait for it to finish.",
                Mode::Uninstall => "Uninstall in progress. Wait for it to finish.",
            };
            self.set_error(message);
            return;
        }
        unsafe {
            let _ = DestroyWindow(self.hwnd);
        }
    }

    fn prepare_path(&mut self, canvas: &Canvas, layout: &Layout) {
        if self.path_prefix_dirty || self.path_prefix.len() != self.path_chars.len() + 1 {
            let mut prefix = Vec::with_capacity(self.path_chars.len() + 1);
            prefix.push(0.0);
            let mut acc = 0.0f32;
            for &ch in &self.path_chars {
                let mut buf = [0u8; 4];
                let s: &str = ch.encode_utf8(&mut buf);
                acc += canvas.text_width(s, 12.5, 400, "mono");
                prefix.push(acc);
            }
            self.path_prefix = prefix;
            self.path_prefix_dirty = false;
        }
        let view = (layout.path.w - 26.0).max(1.0);
        if self.focused == Some(Elem::Path) && self.mode == Mode::Install && !self.form_locked() {
            let caret_x = self
                .path_prefix
                .get(self.path_caret)
                .copied()
                .unwrap_or(0.0);
            if caret_x - self.path_scroll > view {
                self.path_scroll = caret_x - view;
            }
            if caret_x < self.path_scroll {
                self.path_scroll = caret_x;
            }
            let max_scroll =
                (self.path_prefix.last().copied().unwrap_or(0.0) + 8.0 - view).max(0.0);
            self.path_scroll = self.path_scroll.clamp(0.0, max_scroll);
        } else {
            self.path_scroll = 0.0;
        }
    }

    fn paint(&mut self, hwnd: HWND) {
        unsafe {
            let mut ps = PAINTSTRUCT::default();
            let hdc = BeginPaint(hwnd, &mut ps);
            if self.suspend_paint {
                let _ = EndPaint(hwnd, &ps);
                return;
            }
            if !hdc.0.is_null() {
                let mut rc = RECT::default();
                if GetClientRect(hwnd, &mut rc).is_ok() {
                    let w = (rc.right - rc.left).max(1);
                    let h = (rc.bottom - rc.top).max(1);
                    let mem = CreateCompatibleDC(Some(hdc));
                    let bmp = CreateCompatibleBitmap(hdc, w, h);
                    if !mem.0.is_null() && !bmp.0.is_null() {
                        let old = SelectObject(mem, HGDIOBJ(bmp.0));
                        if let Some(canvas) = Canvas::new(mem, self.scale) {
                            let now = Instant::now();
                            let computed = layout::compute(self, &canvas);
                            self.layout = Some(computed.clone());
                            self.prepare_path(&canvas, &computed);
                            let params = draw::PaintParams {
                                prefix: &self.path_prefix,
                                scroll: self.path_scroll,
                                now,
                                elapsed: self.start.elapsed().as_secs_f32(),
                            };
                            draw::paint(&canvas, self, &computed, &params);
                        }
                        let _ = BitBlt(hdc, 0, 0, w, h, Some(mem), 0, 0, SRCCOPY);
                        SelectObject(mem, old);
                        let _ = DeleteObject(HGDIOBJ(bmp.0));
                    }
                    if !mem.0.is_null() {
                        let _ = DeleteDC(mem);
                    }
                }
            }
            let _ = EndPaint(hwnd, &ps);
        }
    }

    fn caret_at(&self, x: f32) -> usize {
        let Some(layout) = &self.layout else {
            return self.path_caret;
        };
        if self.path_prefix.is_empty() {
            return self.path_chars.len();
        }
        let content_x = layout.path.x + 13.0;
        let relative = x - content_x + self.path_scroll;
        let idx = self.path_prefix.partition_point(|&w| w < relative);
        if idx == 0 {
            0
        } else if idx >= self.path_prefix.len() {
            self.path_prefix.len() - 1
        } else {
            let left = relative - self.path_prefix[idx - 1];
            let right = self.path_prefix[idx] - relative;
            if left <= right { idx - 1 } else { idx }
        }
    }

    fn on_mouse_move(&mut self, hwnd: HWND, x: f32, y: f32) {
        if !self.mouse_tracked {
            self.mouse_tracked = true;
            unsafe {
                let mut tme = TRACKMOUSEEVENT {
                    cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                    dwFlags: TME_LEAVE,
                    hwndTrack: hwnd,
                    dwHoverTime: 0,
                };
                let _ = TrackMouseEvent(&mut tme);
            }
        }
        if self.dragging
            && self.focused == Some(Elem::Path)
            && self.mode == Mode::Install
            && !self.form_locked()
        {
            self.path_caret = self.caret_at(x);
            self.invalidate();
            return;
        }
        let next = self
            .layout
            .as_ref()
            .and_then(|layout| layout.hit(x, y))
            .filter(|&elem| self.elem_enabled(elem));
        if self.hover != next {
            self.hover = next;
            self.invalidate();
        }
    }

    fn on_mouse_leave(&mut self) {
        self.mouse_tracked = false;
        if self.hover.is_some() {
            self.hover = None;
            self.invalidate();
        }
    }

    fn on_lbutton_down(&mut self, x: f32, y: f32) {
        let Some(layout) = self.layout.clone() else {
            return;
        };
        if layout.header_drag_at(x, y) {
            unsafe {
                let _ = ReleaseCapture();
                let _ = SendMessageW(
                    self.hwnd,
                    WM_NCLBUTTONDOWN,
                    Some(WPARAM(HTCAPTION as usize)),
                    Some(LPARAM(0)),
                );
            }
            return;
        }
        let hit = layout.hit(x, y);
        let enabled = hit.map(|elem| self.elem_enabled(elem)).unwrap_or(false);
        self.hover = if enabled { hit } else { None };
        if !enabled {
            if self.focused == Some(Elem::Path) {
                self.focused = None;
                self.sel_anchor = None;
                self.dragging = false;
                self.invalidate();
            }
            return;
        }
        let Some(elem) = hit else { return };
        match elem {
            Elem::Minimize => unsafe {
                let _ = ShowWindow(self.hwnd, SW_MINIMIZE);
            },
            Elem::Close => self.request_close(),
            Elem::Recheck => {
                self.focused = Some(Elem::Recheck);
                self.focus_visible = false;
                self.start_recheck();
            }
            Elem::Path => {
                self.focused = Some(Elem::Path);
                self.focus_visible = false;
                let shift = key_down(VK_SHIFT);
                let old = self.path_caret;
                let idx = self.caret_at(x);
                if shift {
                    if self.sel_anchor.is_none() {
                        self.sel_anchor = Some(old);
                    }
                } else {
                    self.sel_anchor = Some(idx);
                }
                self.path_caret = idx;
                self.dragging = true;
                unsafe {
                    SetCapture(self.hwnd);
                }
                self.invalidate();
            }
            Elem::Folder => self.browse_folder(),
            Elem::CheckDesktop | Elem::CheckStart | Elem::CheckLaunch | Elem::CheckPurge => {
                self.focused = Some(elem);
                self.focus_visible = false;
                self.toggle(elem);
            }
            Elem::Secondary => {
                self.focused = Some(Elem::Secondary);
                self.focus_visible = false;
                self.on_secondary();
            }
            Elem::Primary => {
                self.focused = Some(Elem::Primary);
                self.focus_visible = false;
                self.on_primary();
            }
        }
    }

    fn on_lbutton_up(&mut self) {
        if self.dragging {
            self.dragging = false;
            unsafe {
                let _ = ReleaseCapture();
            }
            self.invalidate();
        }
    }

    fn on_set_cursor(&self) {
        let cursor = match self.hover {
            Some(Elem::Path) => self.cursor_ibeam,
            Some(_) => self.cursor_hand,
            None => self.cursor_arrow,
        };
        unsafe {
            SetCursor(Some(cursor));
        }
    }

    fn editing_path(&self) -> bool {
        self.focused == Some(Elem::Path) && self.mode == Mode::Install && !self.form_locked()
    }

    fn delete_selection(&mut self) -> bool {
        if let Some((start, end)) = self.selection() {
            self.path_chars.drain(start..end);
            self.path_caret = start;
            self.sel_anchor = None;
            self.path_prefix_dirty = true;
            self.clear_error();
            true
        } else {
            false
        }
    }

    fn insert_chars(&mut self, chars: &[char]) {
        if chars.is_empty() {
            return;
        }
        self.delete_selection();
        self.clear_error();
        let room = MAX_PATH_CHARS.saturating_sub(self.path_chars.len());
        let take = chars.len().min(room);
        if take == 0 {
            return;
        }
        self.path_chars.splice(
            self.path_caret..self.path_caret,
            chars[..take].iter().copied(),
        );
        self.path_caret += take;
        self.sel_anchor = None;
        self.path_prefix_dirty = true;
        self.invalidate();
    }

    fn backspace(&mut self) {
        if self.delete_selection() {
            self.invalidate();
            return;
        }
        if self.path_caret > 0 {
            self.path_caret -= 1;
            self.path_chars.remove(self.path_caret);
            self.path_prefix_dirty = true;
            self.clear_error();
            self.invalidate();
        }
    }

    fn delete_forward(&mut self) {
        if self.delete_selection() {
            self.invalidate();
            return;
        }
        if self.path_caret < self.path_chars.len() {
            self.path_chars.remove(self.path_caret);
            self.path_prefix_dirty = true;
            self.clear_error();
            self.invalidate();
        }
    }

    fn move_caret(&mut self, target: usize, extend: bool) {
        let target = target.min(self.path_chars.len());
        if extend {
            if self.sel_anchor.is_none() {
                self.sel_anchor = Some(self.path_caret);
            }
        } else {
            self.sel_anchor = None;
        }
        self.path_caret = target;
        self.invalidate();
    }

    fn word_left(&self) -> usize {
        let mut i = self.path_caret.min(self.path_chars.len());
        while i > 0 && is_path_separator(self.path_chars[i - 1]) {
            i -= 1;
        }
        while i > 0 && !is_path_separator(self.path_chars[i - 1]) {
            i -= 1;
        }
        i
    }

    fn word_right(&self) -> usize {
        let len = self.path_chars.len();
        let mut i = self.path_caret.min(len);
        while i < len && !is_path_separator(self.path_chars[i]) {
            i += 1;
        }
        while i < len && is_path_separator(self.path_chars[i]) {
            i += 1;
        }
        i
    }

    fn on_keydown(&mut self, vk: u16) {
        let shift = key_down(VK_SHIFT);
        let ctrl = key_down(VK_CONTROL);

        if vk == VK_TAB.0 {
            self.cycle_focus(shift);
            return;
        }
        if vk == VK_ESCAPE.0 {
            if self.editing_path() {
                self.focused = None;
                self.sel_anchor = None;
                self.invalidate();
            } else {
                self.request_close();
            }
            return;
        }
        if vk == VK_RETURN.0 {
            match self.focused {
                Some(Elem::Secondary) => self.on_secondary(),
                Some(Elem::Primary) => self.on_primary(),
                Some(
                    Elem::CheckDesktop | Elem::CheckStart | Elem::CheckLaunch | Elem::CheckPurge,
                ) => {
                    if let Some(elem) = self.focused {
                        self.toggle(elem);
                    }
                }
                _ => self.on_primary(),
            }
            return;
        }
        if vk == VK_SPACE.0
            && matches!(
                self.focused,
                Some(Elem::CheckDesktop | Elem::CheckStart | Elem::CheckLaunch | Elem::CheckPurge)
            )
        {
            if let Some(elem) = self.focused {
                self.toggle(elem);
            }
            return;
        }

        if !self.editing_path() {
            return;
        }
        if vk == VK_BACK.0 {
            // Backspace arrives through WM_CHAR after TranslateMessage.
            return;
        }
        if vk == VK_DELETE.0 {
            self.delete_forward();
            return;
        }
        if vk == VK_LEFT.0 {
            if ctrl {
                self.move_caret(self.word_left(), shift);
            } else {
                let target = if let Some((start, _)) = self.selection().filter(|_| !shift) {
                    start
                } else {
                    self.path_caret.saturating_sub(1)
                };
                self.move_caret(target, shift);
            }
            return;
        }
        if vk == VK_RIGHT.0 {
            if ctrl {
                self.move_caret(self.word_right(), shift);
            } else {
                let target = if let Some((_, end)) = self.selection().filter(|_| !shift) {
                    end
                } else {
                    (self.path_caret + 1).min(self.path_chars.len())
                };
                self.move_caret(target, shift);
            }
            return;
        }
        if vk == VK_HOME.0 {
            self.move_caret(0, shift);
            return;
        }
        if vk == VK_END.0 {
            self.move_caret(self.path_chars.len(), shift);
            return;
        }
        if ctrl && vk == VK_A.0 {
            self.sel_anchor = Some(0);
            self.path_caret = self.path_chars.len();
            self.invalidate();
            return;
        }
        if ctrl && vk == VK_C.0 {
            if let Some((start, end)) = self.selection() {
                let selected: String = self.path_chars[start..end].iter().collect();
                clipboard_set(self.hwnd, &selected);
            }
            return;
        }
        if ctrl && vk == VK_X.0 {
            if let Some((start, end)) = self.selection() {
                let selected: String = self.path_chars[start..end].iter().collect();
                clipboard_set(self.hwnd, &selected);
                self.delete_selection();
                self.invalidate();
            }
            return;
        }
        if ctrl && vk == VK_V.0 {
            if let Some(text) = clipboard_get(self.hwnd) {
                let chars: Vec<char> = text.chars().filter(|c| !c.is_control()).collect();
                self.insert_chars(&chars);
            }
            return;
        }
        let _ = VK_UP.0;
        let _ = VK_DOWN.0;
    }

    fn on_char(&mut self, ch: u32) {
        if !self.editing_path() {
            return;
        }
        if ch == 8 {
            self.backspace();
            return;
        }
        if ch < 0x20 || ch == 0x7f {
            return;
        }
        if let Some(c) = char::from_u32(ch) {
            self.insert_chars(&[c]);
        }
    }
}

fn is_path_separator(ch: char) -> bool {
    matches!(ch, '\\' | '/' | ' ' | '\t')
}

fn key_down(vk: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY) -> bool {
    unsafe { GetKeyState(vk.0 as i32) < 0 }
}

fn parse_percent(text: &str) -> Option<f32> {
    let pos = text.find('%')?;
    let bytes = text.as_bytes();
    let mut start = pos;
    while start > 0 && (bytes[start - 1].is_ascii_digit() || bytes[start - 1] == b'.') {
        start -= 1;
    }
    if start == pos {
        return None;
    }
    text[start..pos]
        .parse::<f32>()
        .ok()
        .map(|value| (value / 100.0).clamp(0.0, 1.0))
}

fn wake_window(raw: isize) {
    if raw == 0 {
        return;
    }
    unsafe {
        let hwnd = HWND(raw as *mut core::ffi::c_void);
        let _ = PostMessageW(Some(hwnd), WM_APP_WAKE, WPARAM(0), LPARAM(0));
    }
}

fn clipboard_set(hwnd: HWND, text: &str) {
    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        if OpenClipboard(Some(hwnd)).is_err() {
            return;
        }
        let _ = EmptyClipboard();
        if let Ok(handle) = GlobalAlloc(GMEM_MOVEABLE, wide.len() * 2) {
            let ptr = GlobalLock(handle) as *mut u16;
            if !ptr.is_null() {
                std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len());
                let _ = GlobalUnlock(handle);
                let _ = SetClipboardData(CF_UNICODETEXT, Some(HANDLE(handle.0)));
            }
        }
        let _ = CloseClipboard();
    }
}

fn clipboard_get(hwnd: HWND) -> Option<String> {
    unsafe {
        OpenClipboard(Some(hwnd)).ok()?;
        let mut out = None;
        if let Ok(handle) = GetClipboardData(CF_UNICODETEXT) {
            let hglobal = HGLOBAL(handle.0);
            let ptr = GlobalLock(hglobal) as *const u16;
            if !ptr.is_null() {
                let mut len = 0usize;
                while len < 32768 && *ptr.add(len) != 0 {
                    len += 1;
                }
                let slice = std::slice::from_raw_parts(ptr, len);
                out = Some(String::from_utf16_lossy(slice));
                let _ = GlobalUnlock(hglobal);
            }
        }
        let _ = CloseClipboard();
        out
    }
}

/// Show the native folder picker and return the chosen directory.
fn pick_folder(hwnd: HWND, current: &str) -> Option<PathBuf> {
    unsafe {
        let dialog: IFileOpenDialog =
            CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).ok()?;
        let opts = dialog.GetOptions().unwrap_or_default()
            | FOS_PICKFOLDERS
            | FOS_FORCEFILESYSTEM
            | FOS_PATHMUSTEXIST;
        let _ = dialog.SetOptions(opts);
        let title = crate::win::wide("Choose install folder");
        let _ = dialog.SetTitle(PCWSTR(title.as_ptr()));
        let ok_label = crate::win::wide("Select folder");
        let _ = dialog.SetOkButtonLabel(PCWSTR(ok_label.as_ptr()));

        let candidate = Path::new(current.trim());
        let start = if candidate.is_dir() {
            Some(candidate)
        } else {
            candidate.parent().filter(|p| p.is_dir())
        };
        if let Some(start) = start {
            let wide = crate::win::wide(&start.to_string_lossy());
            if let Ok(item) = SHCreateItemFromParsingName::<PCWSTR, Option<&IBindCtx>, IShellItem>(
                PCWSTR(wide.as_ptr()),
                None,
            ) {
                let _ = dialog.SetFolder(&item);
            }
        }

        // A cancelled dialog returns an error; treat it as "keep current path".
        if dialog.Show(Some(hwnd)).is_err() {
            return None;
        }
        let item = dialog.GetResult().ok()?;
        let raw = item.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let path = raw.to_string().ok();
        CoTaskMemFree(Some(raw.0 as *const _));
        path.map(PathBuf::from)
    }
}

fn mouse_xy(lparam: LPARAM, scale: f32) -> (f32, f32) {
    let raw_x = (lparam.0 & 0xFFFF) as i16 as i32;
    let raw_y = ((lparam.0 >> 16) & 0xFFFF) as i16 as i32;
    (raw_x as f32 / scale, raw_y as f32 / scale)
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if msg == WM_NCCREATE {
        unsafe {
            let cs = lparam.0 as *const CREATESTRUCTW;
            if !cs.is_null() {
                let ptr = (*cs).lpCreateParams as isize;
                SetWindowLongPtrW(hwnd, GWLP_USERDATA, ptr);
            }
            return DefWindowProcW(hwnd, msg, wparam, lparam);
        }
    }
    let ptr = unsafe { GetWindowLongPtrW(hwnd, GWLP_USERDATA) } as *mut App;
    if ptr.is_null() {
        return unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) };
    }
    let app = unsafe { &mut *ptr };
    match msg {
        WM_ERASEBKGND => LRESULT(1),
        WM_PAINT => {
            app.paint(hwnd);
            LRESULT(0)
        }
        WM_TIMER => {
            if wparam.0 == TIMER_ID {
                app.tick();
            }
            LRESULT(0)
        }
        WM_ENTERSIZEMOVE => {
            app.suspend_paint = true;
            LRESULT(0)
        }
        WM_EXITSIZEMOVE => {
            app.suspend_paint = false;
            app.invalidate();
            LRESULT(0)
        }
        WM_APP_WAKE => {
            app.on_wake();
            LRESULT(0)
        }
        WM_MOUSEMOVE => {
            let (x, y) = mouse_xy(lparam, app.scale);
            app.on_mouse_move(hwnd, x, y);
            LRESULT(0)
        }
        WM_MOUSELEAVE => {
            app.on_mouse_leave();
            LRESULT(0)
        }
        WM_LBUTTONDOWN => {
            let (x, y) = mouse_xy(lparam, app.scale);
            app.on_lbutton_down(x, y);
            LRESULT(0)
        }
        WM_LBUTTONUP => {
            app.on_lbutton_up();
            LRESULT(0)
        }
        WM_SETCURSOR => {
            app.on_set_cursor();
            LRESULT(1)
        }
        WM_KEYDOWN => {
            app.on_keydown(wparam.0 as u16);
            LRESULT(0)
        }
        WM_CHAR => {
            app.on_char(wparam.0 as u32);
            LRESULT(0)
        }
        WM_CLOSE => {
            app.request_close();
            LRESULT(0)
        }
        WM_DESTROY => {
            app.on_destroy();
            LRESULT(0)
        }
        WM_NCDESTROY => unsafe {
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            DefWindowProcW(hwnd, msg, wparam, lparam)
        },
        _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
    }
}

/// Run the Slate Setup window on the current thread and return the process exit code.
pub fn run(opts: Options) -> i32 {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    }
    let _gdiplus = match crate::canvas::GdiplusGuard::new() {
        Ok(guard) => guard,
        Err(err) => {
            log(&format!("UI failed to start GDI+: {err}"));
            return 1;
        }
    };
    let dpi = unsafe { GetDpiForSystem() };
    let scale = if dpi == 0 { 1.0 } else { dpi as f32 / 96.0 };
    let module = unsafe { GetModuleHandleW(None) }.unwrap_or_default();
    let hinstance = HINSTANCE(module.0);
    let class_name = crate::win::wide("SlateSetupUI");
    let cursor_arrow = unsafe { LoadCursorW(None, IDC_ARROW) }.unwrap_or(HCURSOR(null_mut()));
    let cursor_hand = unsafe { LoadCursorW(None, IDC_HAND) }.unwrap_or(cursor_arrow);
    let cursor_ibeam = unsafe { LoadCursorW(None, IDC_IBEAM) }.unwrap_or(cursor_arrow);
    // Load the embedded Slate icon (resource id 1) for the window class and taskbar.
    // MAKEINTRESOURCEW(1): resource id 1 in the embedded Slate icon.
    let resource_id = PCWSTR(std::ptr::without_provenance::<u16>(1));
    let fallback_icon = unsafe { LoadIconW(None, IDI_APPLICATION) }.unwrap_or(HICON(null_mut()));
    let icon = unsafe {
        LoadImageW(
            Some(hinstance),
            resource_id,
            IMAGE_ICON,
            GetSystemMetrics(SM_CXICON).max(32),
            GetSystemMetrics(SM_CYICON).max(32),
            LR_DEFAULTCOLOR,
        )
    }
    .map(|h| HICON(h.0))
    .unwrap_or(fallback_icon);
    let small_icon = unsafe {
        LoadImageW(
            Some(hinstance),
            resource_id,
            IMAGE_ICON,
            GetSystemMetrics(SM_CXSMICON).max(16),
            GetSystemMetrics(SM_CYSMICON).max(16),
            LR_DEFAULTCOLOR,
        )
    }
    .map(|h| HICON(h.0))
    .unwrap_or(icon);
    let wc = WNDCLASSEXW {
        cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
        style: CS_HREDRAW | CS_VREDRAW,
        lpfnWndProc: Some(wndproc),
        cbClsExtra: 0,
        cbWndExtra: 0,
        hInstance: hinstance,
        hIcon: icon,
        hCursor: cursor_arrow,
        hbrBackground: HBRUSH(null_mut()),
        lpszMenuName: PCWSTR::null(),
        lpszClassName: PCWSTR(class_name.as_ptr()),
        hIconSm: small_icon,
    };
    if unsafe { RegisterClassExW(&wc) } == 0 {
        log("UI failed to register window class");
        return 1;
    }
    let mode = if opts.command == Command::Uninstall {
        Mode::Uninstall
    } else {
        Mode::Install
    };
    let initial_dir = opts
        .dir
        .clone()
        .or_else(|| installed_info().and_then(|info| info.install_location))
        .or_else(|| default_install_dir().ok())
        .unwrap_or_else(|| PathBuf::from(r"%LOCALAPPDATA%\Programs\Slate"));
    let mut app = Box::new(App::new(
        opts,
        mode,
        initial_dir,
        scale,
        cursor_arrow,
        cursor_hand,
        cursor_ibeam,
    ));
    let phys_w = (layout::WIN_W * scale).round() as i32;
    let phys_h = (layout::WIN_H * scale).round() as i32;
    let (screen_w, screen_h) =
        unsafe { (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)) };
    let x = ((screen_w - phys_w) / 2).max(0);
    let y = ((screen_h - phys_h) / 2).max(0);
    let title = crate::win::wide("Slate Setup");
    let hwnd = match unsafe {
        CreateWindowExW(
            WS_EX_APPWINDOW,
            PCWSTR(class_name.as_ptr()),
            PCWSTR(title.as_ptr()),
            WS_POPUP | WS_MINIMIZEBOX | WS_SYSMENU,
            x,
            y,
            phys_w,
            phys_h,
            None,
            None,
            Some(hinstance),
            Some(&*app as *const App as *const core::ffi::c_void),
        )
    } {
        Ok(hwnd) => hwnd,
        Err(err) => {
            log(&format!("UI failed to create window: {err}"));
            return 1;
        }
    };
    app.hwnd = hwnd;
    app.hwnd_raw = hwnd.0 as isize;

    // CODE-44: opening an older setup while a newer Slate is installed asks first.
    if mode == Mode::Install {
        let installed_version = installed_info().and_then(|info| info.version);
        if let Some(current) = crate::detect::downgrade_from(installed_version.as_deref(), VERSION)
        {
            let message = crate::win::wide(&format!(
                "Slate {current} is already installed.\n\nThis setup installs the older version {VERSION}. Older versions may not understand newer settings or chats.\n\nInstall the older version anyway?"
            ));
            let caption = crate::win::wide("Slate Setup");
            let answer = unsafe {
                MessageBoxW(
                    Some(hwnd),
                    PCWSTR(message.as_ptr()),
                    PCWSTR(caption.as_ptr()),
                    MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2,
                )
            };
            if answer != IDYES {
                log(&format!(
                    "Downgrade from {current} to {VERSION} declined by user"
                ));
                unsafe {
                    let _ = DestroyWindow(hwnd);
                }
                drop(app);
                return 0;
            }
            log(&format!(
                "Downgrade from {current} to {VERSION} accepted by user"
            ));
        }
    }

    unsafe {
        let _ = SendMessageW(
            hwnd,
            WM_SETICON,
            Some(WPARAM(ICON_BIG as usize)),
            Some(LPARAM(icon.0 as isize)),
        );
        let _ = SendMessageW(
            hwnd,
            WM_SETICON,
            Some(WPARAM(ICON_SMALL as usize)),
            Some(LPARAM(small_icon.0 as isize)),
        );
    }
    let corner = DWMWCP_ROUND;
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner as *const DWM_WINDOW_CORNER_PREFERENCE as *const core::ffi::c_void,
            std::mem::size_of::<DWM_WINDOW_CORNER_PREFERENCE>() as u32,
        );
        SetTimer(Some(hwnd), TIMER_ID, 16, None);
    }
    app.begin_initial_detection();
    unsafe {
        let _ = ShowWindow(hwnd, SW_SHOW);
        let _ = SetForegroundWindow(hwnd);
        let _ = InvalidateRect(Some(hwnd), None, false);
    }
    let mut msg = MSG::default();
    loop {
        let result = unsafe { GetMessageW(&mut msg, None, 0, 0) };
        if result.0 <= 0 {
            break;
        }
        unsafe {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
    drop(app);
    0
}

#[cfg(test)]
mod tests {
    use super::parse_percent;

    #[test]
    fn parses_download_percentages() {
        assert_eq!(
            parse_percent("Downloading. 45% (4.5 MB/10.0 MB)"),
            Some(0.45)
        );
        assert_eq!(parse_percent("100%"), Some(1.0));
        assert_eq!(parse_percent("Downloading 12.5%"), Some(0.125));
        assert_eq!(parse_percent("no number"), None);
        assert_eq!(parse_percent("50 apples"), None);
    }
}
