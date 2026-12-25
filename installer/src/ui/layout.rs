//! Pixel layout derived from `ref/Slate Setup.html`: the window is the 720px
//! installer card itself (the reference viewport with the outer gutter removed).

use crate::canvas::Canvas;

use super::{App, Mode, Phase};

pub const WIN_W: f32 = 720.0;
pub const WIN_H: f32 = 542.0;
pub const CARD_X: f32 = 0.0;
pub const CARD_Y: f32 = 0.45;
pub const CARD_W: f32 = 720.0;
pub const CARD_RADIUS: f32 = 12.0;

// Pixel-snapped chrome boxes: the reference layout puts the window at 54.45px
// but Chromium rasterizes the outer frame, header, cards and footer on crisp
// integer rows (16..735 / 54..595 etc.). Content offsets below keep the
// original subpixel DOM positions.
pub const CARD_RECT_Y: f32 = 0.0;
pub const CARD_RECT_H: f32 = 542.0;
pub const HEADER_X: f32 = CARD_X + 1.0;
pub const HEADER_Y: f32 = 1.0;
pub const HEADER_W: f32 = CARD_W - 2.0;
pub const HEADER_BOX_H: f32 = 81.0;
pub const HEADER_PAD_H: f32 = 80.0;
pub const CARD1_RECT_Y: f32 = 98.0;
pub const CARD1_RECT_H: f32 = 172.0;
pub const CARD2_RECT_Y: f32 = 286.0;
pub const CARD2_RECT_H: f32 = 174.0;
pub const PATH_RECT_Y: f32 = 340.0;
pub const FOOTER_RECT_Y: f32 = 476.0;
pub const FOOTER_RECT_H: f32 = 65.0;

pub const HERO_X: f32 = CARD_X + 21.0;
pub const HERO_Y: f32 = CARD_Y + 21.0;
pub const WORDMARK_CELL: f32 = 6.0;
pub const VERSION_Y: f32 = CARD_Y + 54.5;

pub const MIN_X: f32 = CARD_X + 631.0;
pub const CLOSE_X: f32 = CARD_X + 671.0;
pub const WIN_BTN_Y: f32 = CARD_Y + 22.0;
pub const WIN_BTN_W: f32 = 32.0;
pub const WIN_BTN_H: f32 = 28.0;

pub const CONTENT_X: f32 = CARD_X + 34.0;
pub const CONTENT_W: f32 = 652.0;

pub const CARD1_X: f32 = CARD_X + 17.0;
pub const CARD1_W: f32 = 686.0;

pub const CARD_TITLE1_Y: f32 = CARD_Y + 115.0;
pub const CARD_TITLE2_Y: f32 = CARD_Y + 306.69;

pub const RECHECK_Y: f32 = CARD_Y + 110.55;
pub const RECHECK_RIGHT: f32 = CARD_X + 694.0;
pub const RECHECK_H: f32 = 24.0;

pub const ROW1_NAME_Y: f32 = CARD_Y + 147.0;
pub const ROW1_DETAIL_Y: f32 = CARD_Y + 167.25;
pub const ROW1_CENTER_Y: f32 = CARD_Y + 165.17;
pub const ROW2_NAME_Y: f32 = CARD_Y + 216.35;
pub const ROW2_DETAIL_Y: f32 = CARD_Y + 236.6;
pub const ROW2_CENTER_Y: f32 = CARD_Y + 234.52;
pub const DIVIDER_Y: f32 = CARD_Y + 199.34;
pub const STATUS_X: f32 = CARD_X + 598.0;
pub const STATUS_W: f32 = 88.0;

pub const PATH_X: f32 = CONTENT_X;
pub const PATH_W: f32 = 608.0;
pub const PATH_H: f32 = 36.0;
pub const FOLDER_X: f32 = CARD_X + 650.0;
pub const FOLDER_W: f32 = 36.0;

pub const CHECKBOX_ROW_Y: f32 = CARD_Y + 391.69;
pub const CHECKBOX_ROW_H: f32 = 17.0;
pub const HELPER_Y: f32 = CARD_Y + 424.69;

pub const FOOTER_Y: f32 = CARD_Y + 475.08;
pub const FOOTER_CONTENT_TOP: f32 = 493.0;
pub const FOOTER_CONTENT_LEFT: f32 = CARD_X + 17.0;
pub const FOOTER_CONTENT_RIGHT: f32 = CARD_X + 703.0;
pub const BUTTON_H: f32 = 32.0;

#[derive(Debug, Clone, Copy, Default)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Rect {
    pub const fn new(x: f32, y: f32, w: f32, h: f32) -> Self {
        Self { x, y, w, h }
    }

    pub fn contains(&self, x: f32, y: f32) -> bool {
        x >= self.x && x <= self.x + self.w && y >= self.y && y <= self.y + self.h
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Elem {
    Minimize,
    Close,
    Recheck,
    Path,
    Folder,
    CheckDesktop,
    CheckStart,
    CheckLaunch,
    CheckPurge,
    Secondary,
    Primary,
}

#[derive(Debug, Clone)]
pub struct CheckItem {
    pub elem: Elem,
    pub label: String,
    pub checked: bool,
    pub box_rect: Rect,
    pub click_rect: Rect,
    pub text_x: f32,
}

#[derive(Debug, Clone)]
pub struct Layout {
    pub card: Rect,
    pub minimize: Rect,
    pub close: Rect,
    pub recheck: Rect,
    pub card1: Rect,
    pub card2: Rect,
    pub path: Rect,
    pub folder: Rect,
    pub checkboxes: Vec<CheckItem>,
    pub secondary: Rect,
    pub primary: Rect,
    pub secondary_label: String,
    pub primary_label: String,
    pub primary_spinner: bool,
    pub secondary_enabled: bool,
    pub primary_enabled: bool,
    pub progress_x: f32,
    pub progress_w: f32,
}

impl Layout {
    pub fn hit(&self, x: f32, y: f32) -> Option<Elem> {
        if self.primary.contains(x, y) {
            return Some(Elem::Primary);
        }
        if self.secondary.w > 0.0 && self.secondary.contains(x, y) {
            return Some(Elem::Secondary);
        }
        if self.recheck.contains(x, y) {
            return Some(Elem::Recheck);
        }
        if self.path.contains(x, y) {
            return Some(Elem::Path);
        }
        if self.folder.contains(x, y) {
            return Some(Elem::Folder);
        }
        for item in &self.checkboxes {
            if item.click_rect.contains(x, y) {
                return Some(item.elem);
            }
        }
        if self.minimize.contains(x, y) {
            return Some(Elem::Minimize);
        }
        if self.close.contains(x, y) {
            return Some(Elem::Close);
        }
        None
    }

    pub fn header_drag_at(&self, x: f32, y: f32) -> bool {
        let in_header = (CARD_X + 1.0..=CARD_X + CARD_W - 1.0).contains(&x)
            && (HEADER_Y..=HEADER_Y + HEADER_PAD_H).contains(&y);
        in_header
            && !self.minimize.contains(x, y)
            && !self.close.contains(x, y)
            && self.hit(x, y).is_none()
    }
}

pub fn compute(app: &App, c: &Canvas) -> Layout {
    let minimize = Rect::new(MIN_X, WIN_BTN_Y, WIN_BTN_W, WIN_BTN_H);
    let close = Rect::new(CLOSE_X, WIN_BTN_Y, WIN_BTN_W, WIN_BTN_H);

    let recheck_label = if app.checking {
        "Checking..."
    } else {
        "Re-check"
    };
    let recheck_text_w = c.text_width(recheck_label, 12.0, 500, "sans");
    let recheck_w = recheck_text_w + 12.0 + 8.0 + 16.0;
    let recheck = Rect::new(RECHECK_RIGHT - recheck_w, RECHECK_Y, recheck_w, RECHECK_H);

    let path = Rect::new(PATH_X, PATH_RECT_Y, PATH_W, PATH_H);
    let folder = Rect::new(FOLDER_X, PATH_RECT_Y, FOLDER_W, PATH_H);

    let mut checkboxes = Vec::new();
    let mut x = CONTENT_X;
    let entries: Vec<(Elem, &str, bool)> = match app.mode {
        Mode::Install => vec![
            (Elem::CheckDesktop, "Desktop shortcut", app.desktop_shortcut),
            (
                Elem::CheckStart,
                "Start Menu shortcut",
                app.start_menu_shortcut,
            ),
            (Elem::CheckLaunch, "Launch after install", app.launch),
        ],
        Mode::Uninstall => vec![(
            Elem::CheckPurge,
            "Also remove Slate settings, chat history and saved API keys",
            app.purge_data,
        )],
    };
    for (elem, label, checked) in entries {
        let text_w = c.text_width(label, 13.0, 400, "sans");
        let label_w = 16.0 + 8.0 + text_w;
        let box_x = x.floor();
        let box_rect = Rect::new(box_x, 393.0, 16.0, 16.0);
        let click_rect = Rect::new(
            box_x,
            CHECKBOX_ROW_Y - 1.0,
            label_w.ceil(),
            CHECKBOX_ROW_H + 1.0,
        );
        checkboxes.push(CheckItem {
            elem,
            label: label.to_string(),
            checked,
            box_rect,
            click_rect,
            text_x: x + 24.0,
        });
        x += label_w + 16.0;
    }

    let (secondary_label, primary_label, primary_spinner, secondary_enabled, primary_enabled) =
        match (app.mode, app.phase) {
            (Mode::Install, Phase::Idle | Phase::Checking) => {
                ("Cancel", "Install", false, true, true)
            }
            (Mode::Install, Phase::Installing) => (
                "Cancel",
                "Installing...",
                true,
                !app.shared.commit_started(),
                false,
            ),
            (Mode::Install, Phase::Done) => ("", "Done", false, false, true),
            (Mode::Uninstall, Phase::Idle | Phase::Checking) => {
                ("Cancel", "Uninstall", false, true, true)
            }
            (Mode::Uninstall, Phase::Installing) => {
                ("Cancel", "Uninstalling...", true, false, false)
            }
            (Mode::Uninstall, Phase::Done) => ("", "Done", false, false, true),
        };

    let primary_text_w = c.text_width(primary_label, 12.5, 600, "sans");
    let mut primary_w = primary_text_w + 32.0;
    if primary_spinner {
        primary_w += 12.0 + 8.0;
    }
    let primary_w = primary_w.max(88.0);
    let primary = Rect::new(
        FOOTER_CONTENT_RIGHT - primary_w,
        FOOTER_CONTENT_TOP,
        primary_w,
        BUTTON_H,
    );
    let secondary = if secondary_label.is_empty() {
        Rect::new(primary.x - 8.0, FOOTER_CONTENT_TOP, 0.0, BUTTON_H)
    } else {
        let secondary_text_w = c.text_width(secondary_label, 12.5, 500, "sans");
        let secondary_w = secondary_text_w + 32.0;
        Rect::new(
            primary.x - 8.0 - secondary_w,
            FOOTER_CONTENT_TOP,
            secondary_w,
            BUTTON_H,
        )
    };

    let progress_x = FOOTER_CONTENT_LEFT;
    let progress_right = if secondary.w > 0.0 {
        secondary.x
    } else {
        primary.x
    };
    let progress_w = (progress_right - 16.0 - progress_x).max(0.0);

    Layout {
        card: Rect::new(CARD_X, CARD_RECT_Y, CARD_W, CARD_RECT_H),
        minimize,
        close,
        recheck,
        card1: Rect::new(CARD1_X, CARD1_RECT_Y, CARD1_W, CARD1_RECT_H),
        card2: Rect::new(CARD1_X, CARD2_RECT_Y, CARD1_W, CARD2_RECT_H),
        path,
        folder,
        checkboxes,
        secondary,
        primary,
        secondary_label: secondary_label.to_string(),
        primary_label: primary_label.to_string(),
        primary_spinner,
        secondary_enabled,
        primary_enabled,
        progress_x,
        progress_w,
    }
}
