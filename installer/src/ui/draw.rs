//! GDI+ painting for the Slate Setup window. Mirrors `ref/Slate Setup.html`.

use std::time::Instant;

use crate::canvas::{Align, Canvas};

use super::layout::*;
use super::util::{ease_out, fade, percent, spinner_cell_phase, spinner_opacity, wordmark_pulse};
use super::{App, Mode, Phase};

const RAIL: u32 = 0xFF09_090B;
const INSET: u32 = 0xFF0C_0C0E;
const CANVAS: u32 = 0xFF12_1215;
const ELEVATED: u32 = 0xFF18_181B;
const HOVER: u32 = 0xFF20_2025;
const TEXT_PRIMARY: u32 = 0xFFFA_FAFA;
const TEXT_SECONDARY: u32 = 0xFFA1_A1AA;
const TEXT_MUTED: u32 = 0xFF71_717A;
const INVERSE: u32 = 0xFF09_090B;
const BORDER_SUBTLE: u32 = 0x0FFF_FFFF;
const BORDER_DEFAULT: u32 = 0x1AFF_FFFF;
const BORDER_STRONG: u32 = 0x2EFF_FFFF;
const BORDER_FOCUS: u32 = 0x6BFF_FFFF;
const CLOSE_HOVER_BG: u32 = 0xFF2B_1416;
const CLOSE_HOVER_FG: u32 = 0xFFFD_A4AF;
const ERROR_TEXT: u32 = 0xFFFD_A4AF;
const PRIMARY_HOVER: u32 = 0xFFE4_E4E7;

pub struct PaintParams<'a> {
    pub prefix: &'a [f32],
    pub scroll: f32,
    pub now: Instant,
    pub elapsed: f32,
}

fn line_h(c: &Canvas, size: f32, weight: u32, family: &str) -> f32 {
    let v = c.line_height(size, weight, family);
    if v.is_finite() && v > 0.0 {
        v
    } else {
        size * 1.33
    }
}

/// Draw a single line whose CSS line-box top is `top`.
#[allow(clippy::too_many_arguments)]
fn text_top(
    c: &Canvas,
    x: f32,
    top: f32,
    css_lh: Option<f32>,
    w: f32,
    text: &str,
    size: f32,
    weight: u32,
    color: u32,
    align: Align,
    family: &str,
    ellipsis: bool,
) {
    if text.is_empty() {
        return;
    }
    let glh = line_h(c, size, weight, family);
    let lh = css_lh.unwrap_or(glh);
    let y = top + (lh - glh) * 0.5;
    c.text_w(
        x,
        y,
        w,
        glh + 4.0,
        text,
        size,
        color,
        weight,
        align,
        family,
        ellipsis,
    );
}

/// Like [`text_top`], with horizontal glyph scaling to offset fallback-font drift.
#[allow(clippy::too_many_arguments)]
fn text_top_scaled(
    c: &Canvas,
    x: f32,
    top: f32,
    css_lh: Option<f32>,
    w: f32,
    text: &str,
    size: f32,
    weight: u32,
    color: u32,
    align: Align,
    family: &str,
    ellipsis: bool,
    sx: f32,
) {
    if text.is_empty() {
        return;
    }
    let glh = line_h(c, size, weight, family);
    let lh = css_lh.unwrap_or(glh);
    let y = top + (lh - glh) * 0.5;
    c.text_w_scaled(
        x,
        y,
        w,
        glh + 4.0,
        text,
        size,
        color,
        weight,
        align,
        family,
        ellipsis,
        sx,
    );
}

/// Draw a single line centered vertically on `center_y`.
#[allow(clippy::too_many_arguments)]
fn text_center(
    c: &Canvas,
    x: f32,
    center_y: f32,
    css_lh: Option<f32>,
    w: f32,
    text: &str,
    size: f32,
    weight: u32,
    color: u32,
    align: Align,
    family: &str,
    ellipsis: bool,
) {
    let glh = line_h(c, size, weight, family);
    let lh = css_lh.unwrap_or(glh);
    text_top(
        c,
        x,
        center_y - lh * 0.5,
        Some(lh),
        w,
        text,
        size,
        weight,
        color,
        align,
        family,
        ellipsis,
    );
}

fn draw_spinner(c: &Canvas, x: f32, y: f32, size: f32, color: u32, elapsed: f32, opacity: f32) {
    let f = size / 24.0;
    let center = fade(fade(color, opacity), 0.32);
    if (center >> 24) > 0 {
        c.fill_rounded(
            x + 10.0 * f,
            y + 10.0 * f,
            4.0 * f,
            4.0 * f,
            0.75 * f,
            center,
        );
    }
    const CELLS: [(f32, f32); 8] = [
        (3.0, 3.0),
        (10.0, 3.0),
        (17.0, 3.0),
        (17.0, 10.0),
        (17.0, 17.0),
        (10.0, 17.0),
        (3.0, 17.0),
        (3.0, 10.0),
    ];
    for (i, &(cx, cy)) in CELLS.iter().enumerate() {
        let a = spinner_opacity(spinner_cell_phase(elapsed, i)) * opacity;
        let col = fade(color, a);
        if (col >> 24) > 0 {
            c.fill_rounded(x + cx * f, y + cy * f, 4.0 * f, 4.0 * f, 0.75 * f, col);
        }
    }
}

fn draw_refresh_icon(c: &Canvas, x: f32, y: f32, size: f32, color: u32) {
    let f = size / 24.0;
    let stroke = 1.95 * f;
    let px = |v: f32| x + v * f;
    let py = |v: f32| y + v * f;

    // First arc + arrow.
    let p = c.path_new();
    c.path_arc(p, px(4.0), py(4.0), 16.0 * f, 16.0 * f, 180.0, 135.0);
    c.path_line(p, px(17.657), py(6.343), px(20.0), py(8.5));
    c.path_start_figure(p);
    c.path_polyline(
        p,
        &[
            (px(20.0), py(4.0)),
            (px(20.0), py(8.5)),
            (px(15.5), py(8.5)),
        ],
    );
    c.stroke_path_round(p, color, stroke);
    c.path_delete(p);

    // Second arc + arrow.
    let p = c.path_new();
    c.path_arc(p, px(4.0), py(4.0), 16.0 * f, 16.0 * f, 0.0, 135.0);
    c.path_line(p, px(6.343), py(17.657), px(4.0), py(15.5));
    c.path_start_figure(p);
    c.path_polyline(
        p,
        &[
            (px(4.0), py(20.0)),
            (px(4.0), py(15.5)),
            (px(8.5), py(15.5)),
        ],
    );
    c.stroke_path_round(p, color, stroke);
    c.path_delete(p);
}

fn draw_folder_icon(c: &Canvas, x: f32, y: f32, size: f32, color: u32) {
    let f = size / 24.0;
    let stroke = 1.6 * f;
    let px = |v: f32| x + v * f;
    let py = |v: f32| y + v * f;

    let p = c.path_new();
    c.path_arc(p, px(3.0), py(4.0), 5.0 * f, 5.0 * f, 180.0, 90.0);
    c.path_line(p, px(5.5), py(4.0), px(9.0), py(4.0));
    c.path_line(p, px(9.0), py(4.0), px(11.5), py(6.5));
    c.path_line(p, px(11.5), py(6.5), px(18.5), py(6.5));
    c.path_arc(p, px(16.0), py(6.5), 5.0 * f, 5.0 * f, 270.0, 90.0);
    c.path_line(p, px(21.0), py(9.0), px(21.0), py(17.5));
    c.path_arc(p, px(16.0), py(15.0), 5.0 * f, 5.0 * f, 0.0, 90.0);
    c.path_line(p, px(18.5), py(20.0), px(5.5), py(20.0));
    c.path_arc(p, px(3.0), py(15.0), 5.0 * f, 5.0 * f, 90.0, 90.0);
    c.path_line(p, px(3.0), py(17.5), px(3.0), py(6.5));
    c.path_close(p);
    c.stroke_path_round(p, color, stroke);
    c.path_delete(p);

    let p = c.path_new();
    c.path_polyline(p, &[(px(21.0), py(9.5)), (px(21.0), py(17.5))]);
    c.path_arc(p, px(16.0), py(15.0), 5.0 * f, 5.0 * f, 0.0, 90.0);
    c.path_line(p, px(18.5), py(20.0), px(5.5), py(20.0));
    c.path_arc(p, px(3.0), py(15.0), 5.0 * f, 5.0 * f, 90.0, 90.0);
    c.path_line(p, px(3.0), py(17.5), px(3.0), py(9.5));
    c.stroke_path_round(p, color, stroke);
    c.path_delete(p);
}

fn draw_checkmark(c: &Canvas, box_x: f32, box_y: f32, color: u32) {
    let f = 12.0 / 24.0;
    let ox = box_x + 2.0;
    let oy = box_y + 2.0;
    let p = c.path_new();
    c.path_polyline(
        p,
        &[
            (ox + 5.0 * f, oy + 12.5 * f),
            (ox + 9.5 * f, oy + 17.0 * f),
            (ox + 19.0 * f, oy + 7.5 * f),
        ],
    );
    c.stroke_path_round(p, color, 2.6 * f);
    c.path_delete(p);
}

fn draw_header(c: &Canvas, app: &App, layout: &Layout, p: &PaintParams) {
    let hx = HEADER_X;
    let hy = HEADER_Y;
    let hw = HEADER_W;
    let hh = HEADER_BOX_H;

    c.fill_linear_v(hx, hy, hw, hh, 0xFF0D_0D10, 0xFF09_090B);

    let cx = hx + hw * 0.85;
    let cy = hy + hh * 0.5;
    let rx = hw * 0.65 * 0.72;
    let ry = hh * 1.40 * 0.72;
    c.fill_radial_ellipse(cx, cy, rx, ry, 0x0BFF_FFFF, 0x00FF_FFFF);

    // Hero pixel dot grid with CSS two-axis mask.
    let col = hx + 8.0;
    let mut x = col;
    while x <= hx + hw {
        let t = ((hx + hw) - x) / hw;
        let hm = if t <= 0.0 {
            0.0
        } else if t < 0.18 {
            t / 0.18 * 0.85
        } else if t < 0.48 {
            0.85 + (t - 0.18) / 0.30 * (0.70 - 0.85)
        } else if t < 0.72 {
            0.70 + (t - 0.48) / 0.24 * (0.12 - 0.70)
        } else if t < 0.82 {
            0.12 + (t - 0.72) / 0.10 * (0.0 - 0.12)
        } else {
            0.0
        };
        if hm > 0.004 {
            let mut y = hy + 8.0;
            while y <= hy + hh {
                let ty = (y - hy) / hh;
                let vm = if ty < 0.2 {
                    ty / 0.2
                } else if ty <= 0.8 {
                    1.0
                } else if ty < 1.0 {
                    (1.0 - ty) / 0.2
                } else {
                    0.0
                };
                let alpha = (0.12 * hm * vm * 255.0).round() as u32;
                if alpha >= 1 {
                    // CSS radial-gradient(1px) rasterizes to a crisp 2x2 dot block.
                    c.fill_rect(x - 1.0, y - 1.0, 2.0, 2.0, (alpha << 24) | 0x00FF_FFFF);
                }
                y += 8.0;
            }
        }
        x += 8.0;
    }

    // Bottom border + gradient accent.
    c.fill_rect(hx, hy + hh - 1.0, hw, 1.0, BORDER_DEFAULT);
    c.fill_linear_h_stops(
        hx,
        hy + hh - 1.0,
        hw,
        1.0,
        &[
            (0.0, 0x00FF_FFFF),
            (0.4, BORDER_DEFAULT),
            (1.0, 0x00FF_FFFF),
        ],
    );

    // Pixel wordmark + pulsing dot.
    let pulse = wordmark_pulse(p.elapsed);
    c.wordmark(
        HERO_X,
        HERO_Y,
        WORDMARK_CELL,
        TEXT_PRIMARY,
        fade(TEXT_PRIMARY, pulse),
    );

    // Version badge (mono, 10px, letter-spacing 0.02em).
    let badge_color = fade(TEXT_PRIMARY, 0.45);
    let badge_size = 10.5;
    let adv = 6.08;
    let mut pen = HERO_X + 0.6;
    for ch in format!("Version {}", crate::payload::VERSION).chars() {
        if ch != ' ' {
            let s = ch.to_string();
            text_top(
                c,
                pen,
                VERSION_Y,
                Some(10.0),
                30.0,
                &s,
                badge_size,
                500,
                badge_color,
                Align::Near,
                "mono",
                false,
            );
        }
        pen += adv;
    }

    // Window controls.
    draw_win_button(
        c,
        app,
        layout.minimize,
        Elem::Minimize,
        app.hover == Some(Elem::Minimize),
        false,
        p,
    );
    draw_win_button(
        c,
        app,
        layout.close,
        Elem::Close,
        app.hover == Some(Elem::Close),
        true,
        p,
    );
}

fn draw_win_button(
    c: &Canvas,
    app: &App,
    r: Rect,
    elem: Elem,
    hovered: bool,
    is_close: bool,
    _p: &PaintParams,
) {
    if hovered {
        let bg = if is_close { CLOSE_HOVER_BG } else { HOVER };
        c.fill_rounded(r.x, r.y, r.w, r.h, 6.0, bg);
    }
    let color = if hovered {
        if is_close {
            CLOSE_HOVER_FG
        } else {
            TEXT_PRIMARY
        }
    } else {
        TEXT_SECONDARY
    };
    let f = 14.0 / 24.0;
    let ox = r.x + (r.w - 14.0) * 0.5;
    let oy = r.y + (r.h - 14.0) * 0.5;
    let stroke = 1.75 * f;
    if is_close {
        let p = c.path_new();
        c.path_line(p, ox + 7.0 * f, oy + 7.0 * f, ox + 17.0 * f, oy + 17.0 * f);
        c.path_start_figure(p);
        c.path_line(p, ox + 17.0 * f, oy + 7.0 * f, ox + 7.0 * f, oy + 17.0 * f);
        c.stroke_path_round(p, color, stroke);
        c.path_delete(p);
    } else {
        let p = c.path_new();
        c.path_line(p, ox + 6.5 * f, oy + 12.0 * f, ox + 17.5 * f, oy + 12.0 * f);
        c.stroke_path_round(p, color, stroke);
        c.path_delete(p);
    }
    if app.focused == Some(elem) && app.focus_visible {
        c.stroke_rounded(
            r.x + 2.0,
            r.y + 2.0,
            r.w - 4.0,
            r.h - 4.0,
            4.0,
            BORDER_FOCUS,
            1.5,
        );
    }
}

fn draw_card_shell(c: &Canvas, r: Rect) {
    c.fill_rounded(r.x, r.y, r.w, r.h, 8.0, ELEVATED);
    c.stroke_rounded(
        r.x + 0.5,
        r.y + 0.5,
        r.w - 1.0,
        r.h - 1.0,
        7.5,
        BORDER_DEFAULT,
        1.0,
    );
}

fn dep_texts(app: &App) -> (String, String, String, String, bool) {
    if app.checking || !app.has_detection {
        return (
            "Checking".into(),
            "Verifying WebView2 Runtime availability...".into(),
            "Checking".into(),
            "Pinging 127.0.0.1:11434...".into(),
            true,
        );
    }
    let (wv_status, wv_detail) = if app.webview.installed {
        (
            "Installed".to_string(),
            match &app.webview.version {
                Some(v) if !v.trim().is_empty() => format!("Runtime {} is ready.", v.trim()),
                _ => "Runtime is ready.".to_string(),
            },
        )
    } else {
        (
            "Missing".to_string(),
            "Not installed. Slate Setup will install the WebView2 Runtime automatically."
                .to_string(),
        )
    };
    let (oll_status, oll_detail);
    if app.ollama.running {
        oll_status = "Installed".to_string();
        oll_detail = format!(
            "Running on 127.0.0.1:11434 ({})",
            app.ollama.version.as_deref().unwrap_or("unknown")
        );
    } else if let Some(exe) = &app.ollama.exe {
        oll_status = "Not running".to_string();
        oll_detail = format!("Found at {} (daemon not running)", exe.display());
    } else {
        oll_status = "Missing".to_string();
        oll_detail = "Not installed. Install Ollama for local models (optional).".to_string();
    }
    (wv_status, wv_detail, oll_status, oll_detail, false)
}

fn draw_text_scaled(c: &Canvas, x: f32, center_y: f32, w: f32, text: &str, color: u32, sx: f32) {
    let glh = line_h(c, 13.0, 500, "sans");
    c.text_w_scaled(
        x,
        center_y - glh * 0.5,
        w,
        glh + 4.0,
        text,
        13.0,
        color,
        500,
        Align::Near,
        "sans",
        false,
        sx,
    );
}

fn draw_status(c: &Canvas, text: &str, checking: bool, center_y: f32, elapsed: f32) {
    let color = if checking {
        TEXT_SECONDARY
    } else {
        TEXT_PRIMARY
    };
    let right = STATUS_X + STATUS_W;
    let sx = 0.98;
    let tw = c.text_width(text, 13.0, 500, "sans") * sx;
    if checking {
        let total = 12.0 + 8.0 + tw;
        let x0 = right - total;
        draw_spinner(c, x0, center_y - 6.0, 12.0, TEXT_SECONDARY, elapsed, 1.0);
        draw_text_scaled(c, x0 + 20.0, center_y, tw + 4.0, text, color, sx);
    } else {
        draw_text_scaled(c, right - tw - 0.2, center_y, tw + 4.0, text, color, sx);
    }
}

fn draw_card1(c: &Canvas, app: &App, layout: &Layout, p: &PaintParams) {
    draw_card_shell(c, layout.card1);
    let l = layout;

    // Title.
    text_top(
        c,
        CONTENT_X,
        CARD_TITLE1_Y,
        None,
        200.0,
        "Setup check",
        12.0,
        500,
        TEXT_SECONDARY,
        Align::Near,
        "sans",
        false,
    );

    // Re-check button.
    let locked = app.form_locked();
    let enabled = !app.checking && !locked;
    let hovered = enabled && app.hover == Some(Elem::Recheck);
    let opacity = if enabled { 1.0 } else { 0.65 };
    let r = l.recheck;
    if hovered {
        c.fill_rounded(r.x, r.y, r.w, r.h, 6.0, HOVER);
    }
    let fg = fade(
        if hovered {
            TEXT_PRIMARY
        } else {
            TEXT_SECONDARY
        },
        opacity,
    );
    if app.checking {
        draw_spinner(
            c,
            r.x + 8.0,
            r.y + 6.0,
            12.0,
            TEXT_SECONDARY,
            p.elapsed,
            opacity,
        );
    } else {
        draw_refresh_icon(c, r.x + 8.0, r.y + 6.0, 12.0, fg);
    }
    text_center(
        c,
        r.x + 28.0,
        r.y + 12.0,
        None,
        r.w - 28.0,
        if app.checking {
            "Checking..."
        } else {
            "Re-check"
        },
        12.0,
        500,
        fg,
        Align::Near,
        "sans",
        false,
    );
    if app.focused == Some(Elem::Recheck) && app.focus_visible {
        c.stroke_rounded(
            r.x - 1.75,
            r.y - 1.75,
            r.w + 3.5,
            r.h + 3.5,
            7.75,
            BORDER_FOCUS,
            1.5,
        );
    }

    // Divider between dependency rows.
    c.fill_rect(CONTENT_X, DIVIDER_Y, CONTENT_W, 1.0, BORDER_SUBTLE);

    let (wv_status, wv_detail, oll_status, oll_detail, checking) = dep_texts(app);

    text_top_scaled(
        c,
        CONTENT_X,
        ROW1_NAME_Y,
        Some(16.25),
        300.0,
        "WebView2 Runtime",
        13.0,
        600,
        TEXT_PRIMARY,
        Align::Near,
        "sans",
        false,
        0.974,
    );
    text_top(
        c,
        CONTENT_X,
        ROW1_DETAIL_Y,
        Some(16.1),
        STATUS_X - 16.0 - CONTENT_X,
        &wv_detail,
        11.5,
        400,
        TEXT_MUTED,
        Align::Near,
        "mono",
        true,
    );
    draw_status(c, &wv_status, checking, ROW1_CENTER_Y + 1.0, p.elapsed);

    text_top(
        c,
        CONTENT_X,
        ROW2_NAME_Y,
        Some(16.25),
        300.0,
        "Ollama",
        13.0,
        600,
        TEXT_PRIMARY,
        Align::Near,
        "sans",
        false,
    );
    text_top(
        c,
        CONTENT_X,
        ROW2_DETAIL_Y,
        Some(16.1),
        STATUS_X - 16.0 - CONTENT_X,
        &oll_detail,
        11.5,
        400,
        TEXT_MUTED,
        Align::Near,
        "mono",
        true,
    );
    draw_status(c, &oll_status, checking, ROW2_CENTER_Y, p.elapsed);
}

fn helper_caption(mode: Mode) -> &'static str {
    match mode {
        Mode::Install => {
            "Per-user install - no administrator required. Uninstall anytime from Windows Settings > Apps."
        }
        Mode::Uninstall => {
            "Uninstall removes Slate for this user. Settings, chat history and saved API keys are removed only if ticked."
        }
    }
}

fn draw_card2(c: &Canvas, app: &App, layout: &Layout, p: &PaintParams) {
    let l = layout;
    draw_card_shell(c, l.card2);
    text_top(
        c,
        CONTENT_X,
        CARD_TITLE2_Y,
        None,
        200.0,
        "Install location",
        12.0,
        500,
        TEXT_SECONDARY,
        Align::Near,
        "sans",
        false,
    );

    let locked = app.form_locked();
    let path_enabled = app.mode == Mode::Install && !locked;
    let r = l.path;
    let focused = path_enabled && app.focused == Some(Elem::Path);
    let hovered = path_enabled && app.hover == Some(Elem::Path);
    let opacity = if path_enabled { 1.0 } else { 0.55 };

    if focused {
        c.fill_rounded(r.x - 2.0, r.y - 2.0, r.w + 4.0, r.h + 4.0, 8.0, 0x14FF_FFFF);
    }
    c.fill_rounded(r.x, r.y, r.w, r.h, 6.0, fade(INSET, opacity));
    let border = if focused {
        BORDER_FOCUS
    } else if hovered {
        BORDER_STRONG
    } else {
        BORDER_DEFAULT
    };
    c.stroke_rounded(
        r.x + 0.5,
        r.y + 0.5,
        r.w - 1.0,
        r.h - 1.0,
        5.5,
        fade(border, opacity),
        1.0,
    );

    // Path text, selection and caret.
    let content_x = r.x + 1.0 + 12.0;
    let clip_x = r.x + 1.0;
    let clip_w = r.w - 2.0;
    let text_color = fade(TEXT_PRIMARY, opacity);
    let center_y = r.y + r.h * 0.5;
    let sel = if focused { app.selection() } else { None };
    c.clip_rect(clip_x, r.y + 1.0, clip_w, r.h - 2.0);
    if let Some((a, b)) = sel {
        let x1 = content_x + p.prefix.get(a).copied().unwrap_or(0.0) - p.scroll;
        let x2 = content_x + p.prefix.get(b).copied().unwrap_or(0.0) - p.scroll;
        if x2 > x1 {
            c.fill_rect(
                x1.max(clip_x),
                center_y - 8.25,
                (x2.min(clip_x + clip_w) - x1.max(clip_x)).max(0.0),
                16.5,
                0x663B_82F6,
            );
        }
    }
    text_center(
        c,
        content_x - p.scroll,
        center_y,
        None,
        5000.0,
        &app.path_string(),
        12.5,
        400,
        text_color,
        Align::Near,
        "mono",
        false,
    );
    if focused {
        let cx = content_x + p.prefix.get(app.path_caret).copied().unwrap_or(0.0) - p.scroll;
        if cx >= clip_x - 0.5 && cx <= clip_x + clip_w + 0.5 {
            c.fill_rect(
                cx.clamp(clip_x, clip_x + clip_w - 1.0),
                r.y + 8.0,
                1.0,
                20.0,
                TEXT_PRIMARY,
            );
        }
    }
    c.reset_clip();

    // Folder button.
    let folder_enabled = app.mode == Mode::Install && !locked;
    let fr = l.folder;
    let f_hover = folder_enabled && app.hover == Some(Elem::Folder);
    let f_opacity = if folder_enabled { 1.0 } else { 0.55 };
    c.fill_rounded(
        fr.x,
        fr.y,
        fr.w,
        fr.h,
        6.0,
        fade(if f_hover { HOVER } else { INSET }, f_opacity),
    );
    c.stroke_rounded(
        fr.x + 0.5,
        fr.y + 0.5,
        fr.w - 1.0,
        fr.h - 1.0,
        5.5,
        fade(
            if f_hover {
                BORDER_STRONG
            } else {
                BORDER_DEFAULT
            },
            f_opacity,
        ),
        1.0,
    );
    let fg = fade(
        if f_hover {
            TEXT_PRIMARY
        } else {
            TEXT_SECONDARY
        },
        f_opacity,
    );
    draw_folder_icon(c, fr.x + 10.0, fr.y + 10.0, 16.0, fg);
    if app.focused == Some(Elem::Folder) && app.focus_visible && folder_enabled {
        c.stroke_rounded(
            fr.x - 2.75,
            fr.y - 2.75,
            fr.w + 5.5,
            fr.h + 5.5,
            8.75,
            BORDER_FOCUS,
            1.5,
        );
    }

    // Checkboxes.
    for item in &l.checkboxes {
        let enabled = !locked;
        let op = if enabled { 1.0 } else { 0.55 };
        let hovered = enabled && app.hover == Some(item.elem);
        let focused = enabled && app.focus_visible && app.focused == Some(item.elem);
        let bx = item.box_rect.x;
        let by = item.box_rect.y;
        if focused {
            c.fill_rounded(bx - 2.0, by - 2.0, 20.0, 20.0, 6.0, 0x38FF_FFFF);
        }
        if item.checked {
            let col = fade(TEXT_PRIMARY, op);
            c.fill_rounded(bx, by, 16.0, 16.0, 4.0, col);
            c.stroke_rounded(bx + 0.5, by + 0.5, 15.0, 15.0, 3.5, col, 1.0);
            draw_checkmark(c, bx, by, fade(INVERSE, op));
        } else {
            c.fill_rounded(bx, by, 16.0, 16.0, 4.0, fade(INSET, op));
            let bcol = if hovered {
                fade(TEXT_SECONDARY, op)
            } else {
                fade(BORDER_STRONG, op)
            };
            c.stroke_rounded(bx + 0.5, by + 0.5, 15.0, 15.0, 3.5, bcol, 1.0);
        }
        let label_color = fade(
            if hovered {
                TEXT_PRIMARY
            } else {
                TEXT_SECONDARY
            },
            op,
        );
        text_center(
            c,
            item.text_x,
            by + 8.0,
            Some(17.0),
            600.0,
            &item.label,
            13.0,
            400,
            label_color,
            Align::Near,
            "sans",
            false,
        );
    }

    // Helper caption, or the persistent inline error when present.
    if let Some(error) = &app.error {
        text_top(
            c,
            CONTENT_X,
            HELPER_Y,
            Some(17.4),
            CONTENT_W,
            error,
            12.0,
            500,
            ERROR_TEXT,
            Align::Near,
            "sans",
            true,
        );
    } else {
        text_top(
            c,
            CONTENT_X,
            HELPER_Y,
            Some(17.4),
            CONTENT_W,
            helper_caption(app.mode),
            12.0,
            400,
            TEXT_MUTED,
            Align::Near,
            "sans",
            false,
        );
    }
}

fn draw_footer(c: &Canvas, app: &App, layout: &Layout, p: &PaintParams) {
    let l = layout;
    let fx = CARD_X + 1.0;
    let fw = CARD_W - 2.0;
    c.fill_rect(fx, FOOTER_RECT_Y, fw, FOOTER_RECT_H, RAIL);
    c.fill_rect(fx, FOOTER_RECT_Y, fw, 1.0, BORDER_SUBTLE);

    // Progress panel.
    if app.progress_anim > 0.001 {
        let anim = ease_out(app.progress_anim.clamp(0.0, 1.0));
        let panel_y = FOOTER_Y + 19.0 + 2.0 * (1.0 - anim);
        let px = l.progress_x;
        let pw = l.progress_w;
        let label = if app.cancel_pending && app.phase == Phase::Installing {
            "Cancelling…".to_string()
        } else {
            app.progress_label.clone()
        };
        let step_text = if app.progress_steps > 0 {
            format!(
                "{}/{}",
                app.progress_step.min(app.progress_steps),
                app.progress_steps
            )
        } else {
            String::new()
        };
        let pct_text = format!("{}%", percent(app.progress_target));
        let step_w = if step_text.is_empty() {
            0.0
        } else {
            c.text_width(&step_text, 11.5, 400, "mono")
        };
        let pct_w = c.text_width(&pct_text, 11.5, 400, "mono");
        let meta_w = if step_w > 0.0 {
            step_w + 8.0 + pct_w
        } else {
            pct_w
        };

        let label_color = fade(TEXT_SECONDARY, anim);
        let meta_color = fade(TEXT_MUTED, anim);
        let meta_center = panel_y + 8.0;
        text_center(
            c,
            px,
            meta_center,
            Some(16.0),
            (pw - meta_w - 12.0).max(0.0),
            &label,
            12.0,
            500,
            label_color,
            Align::Near,
            "sans",
            true,
        );
        let right = px + pw;
        text_center(
            c,
            right - pct_w - 1.0,
            meta_center,
            Some(16.0),
            pct_w + 4.0,
            &pct_text,
            11.5,
            400,
            meta_color,
            Align::Near,
            "mono",
            false,
        );
        if step_w > 0.0 {
            text_center(
                c,
                right - pct_w - 8.0 - step_w - 1.0,
                meta_center,
                Some(16.0),
                step_w + 4.0,
                &step_text,
                11.5,
                400,
                meta_color,
                Align::Near,
                "mono",
                false,
            );
        }

        // Track and fill.
        let track_y = panel_y + 24.0;
        c.fill_rounded(px, track_y, pw, 4.0, 2.0, fade(HOVER, anim));
        let value = app.progress_display(p.now).clamp(0.0, 1.0);
        let fill_w = pw * value;
        if fill_w > 0.05 {
            let w = fill_w.min(pw);
            c.fill_rounded(px, track_y, w, 4.0, 2.0, fade(TEXT_PRIMARY, anim));
        }
    }

    // Buttons.
    if l.secondary.w > 0.0 {
        let sr = l.secondary;
        let s_enabled = l.secondary_enabled && !app.cancel_pending;
        let s_op = if s_enabled { 1.0 } else { 0.65 };
        let s_hover = s_enabled && app.hover == Some(Elem::Secondary);
        if s_enabled && app.focused == Some(Elem::Secondary) && app.focus_visible {
            c.fill_rounded(
                sr.x - 2.0,
                sr.y - 2.0,
                sr.w + 4.0,
                sr.h + 4.0,
                8.0,
                0x3DFF_FFFF,
            );
        }
        c.fill_rounded(
            sr.x,
            sr.y,
            sr.w,
            sr.h,
            6.0,
            fade(if s_hover { HOVER } else { ELEVATED }, s_op),
        );
        c.stroke_rounded(
            sr.x + 0.5,
            sr.y + 0.5,
            sr.w - 1.0,
            sr.h - 1.0,
            5.5,
            fade(
                if s_hover {
                    BORDER_STRONG
                } else {
                    BORDER_DEFAULT
                },
                s_op,
            ),
            1.0,
        );
        text_center(
            c,
            sr.x,
            sr.y + sr.h * 0.5 - 0.5,
            None,
            sr.w,
            &l.secondary_label,
            12.5,
            500,
            fade(
                if s_hover {
                    TEXT_PRIMARY
                } else {
                    TEXT_SECONDARY
                },
                s_op,
            ),
            Align::Center,
            "sans",
            false,
        );
    }

    let pr = l.primary;
    let p_enabled = l.primary_enabled && !app.cancel_pending;
    let p_op = if p_enabled { 1.0 } else { 0.65 };
    let p_hover = p_enabled && app.hover == Some(Elem::Primary);
    if p_enabled && app.focused == Some(Elem::Primary) && app.focus_visible {
        c.fill_rounded(
            pr.x - 2.0,
            pr.y - 2.0,
            pr.w + 4.0,
            pr.h + 4.0,
            8.0,
            0x3DFF_FFFF,
        );
    }
    let bg = if p_hover { PRIMARY_HOVER } else { TEXT_PRIMARY };
    c.fill_rounded(pr.x, pr.y, pr.w, pr.h, 6.0, fade(bg, p_op));
    c.stroke_rounded(
        pr.x + 0.5,
        pr.y + 0.5,
        pr.w - 1.0,
        pr.h - 1.0,
        5.5,
        fade(bg, p_op),
        1.0,
    );
    let ink = fade(INVERSE, p_op);
    if l.primary_spinner {
        let tw = c.text_width(&l.primary_label, 12.5, 600, "sans");
        let total = 12.0 + 8.0 + tw;
        let x0 = pr.x + (pr.w - total) * 0.5;
        draw_spinner(
            c,
            x0,
            pr.y + pr.h * 0.5 - 6.0,
            12.0,
            INVERSE,
            p.elapsed,
            p_op,
        );
        text_center(
            c,
            x0 + 20.0,
            pr.y + pr.h * 0.5 - 0.5,
            None,
            tw + 4.0,
            &l.primary_label,
            12.5,
            600,
            ink,
            Align::Near,
            "sans",
            false,
        );
    } else {
        text_center(
            c,
            pr.x,
            pr.y + pr.h * 0.5 - 0.5,
            None,
            pr.w,
            &l.primary_label,
            12.5,
            600,
            ink,
            Align::Center,
            "sans",
            false,
        );
    }
}

pub fn paint(c: &Canvas, app: &App, layout: &Layout, p: &PaintParams) {
    c.clear(CANVAS);

    // Card background + the subtle 1px inset ring (rgba(255,255,255,0.02)).
    let card = layout.card;
    c.fill_rounded(card.x, card.y, card.w, card.h, CARD_RADIUS, CANVAS);
    c.stroke_rounded(
        card.x + 1.5,
        card.y + 1.5,
        card.w - 3.0,
        card.h - 3.0,
        CARD_RADIUS - 1.0,
        0x05FF_FFFF,
        1.0,
    );

    // Header clipped to the rounded card top corners.
    c.clip_rounded(card.x + 1.0, card.y + 1.0, card.w - 2.0, card.h - 2.0, 11.0);
    draw_header(c, app, layout, p);
    c.reset_clip();

    draw_card1(c, app, layout, p);
    draw_card2(c, app, layout, p);

    // Footer clipped to rounded bottom corners.
    c.clip_rounded(card.x + 1.0, card.y + 1.0, card.w - 2.0, card.h - 2.0, 11.0);
    draw_footer(c, app, layout, p);
    c.reset_clip();

    // Card border on top.
    c.stroke_rounded(
        card.x + 0.5,
        card.y + 0.5,
        card.w - 1.0,
        card.h - 1.0,
        11.5,
        BORDER_DEFAULT,
        1.0,
    );
}
