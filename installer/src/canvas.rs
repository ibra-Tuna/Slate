//! GDI+ drawing helper for the custom Slate Setup window (antialiased rounded
//! shapes, text, and the pixel-glyph Slate brand mark).
#![allow(clippy::not_unsafe_ptr_arg_deref)]

use std::ptr::null_mut;

use windows::Win32::Graphics::Gdi::HDC;
use windows::Win32::Graphics::GdiPlus::{
    CombineModeIntersect, CombineModeReplace, DashCapRound, FillModeWinding, FontStyleBold,
    FontStyleRegular, GdipAddPathArc, GdipAddPathBezier, GdipAddPathEllipse, GdipAddPathLine,
    GdipAddPathLine2, GdipAddPathRectangle, GdipCloneStringFormat, GdipClosePathFigure,
    GdipCreateFont, GdipCreateFontFamilyFromName, GdipCreateFromHDC, GdipCreateLineBrushFromRect,
    GdipCreateMatrix2, GdipCreatePath, GdipCreatePathGradientFromPath, GdipCreatePen1,
    GdipCreateSolidFill, GdipCreateStringFormat, GdipDeleteBrush, GdipDeleteFont,
    GdipDeleteFontFamily, GdipDeleteGraphics, GdipDeleteMatrix, GdipDeletePath, GdipDeletePen,
    GdipDeleteStringFormat, GdipDrawArc, GdipDrawLine, GdipDrawPath, GdipDrawString,
    GdipFillEllipse, GdipFillPath, GdipFillRectangle, GdipGetFontHeight, GdipGraphicsClear,
    GdipMeasureString, GdipResetClip, GdipResetWorldTransform, GdipSetClipPath, GdipSetClipRect,
    GdipSetLinePresetBlend, GdipSetPathGradientCenterColor, GdipSetPathGradientCenterPoint,
    GdipSetPathGradientSurroundColorsWithCount, GdipSetPenLineCap197819, GdipSetPenLineJoin,
    GdipSetPixelOffsetMode, GdipSetSmoothingMode, GdipSetStringFormatAlign,
    GdipSetStringFormatFlags, GdipSetStringFormatLineAlign, GdipSetStringFormatTrimming,
    GdipSetTextRenderingHint, GdipSetWorldTransform, GdipStartPathFigure,
    GdipStringFormatGetGenericTypographic, GdiplusShutdown, GdiplusStartup, GdiplusStartupInput,
    GdiplusStartupOutput, GpBrush, GpFont, GpFontFamily, GpGraphics, GpLineGradient, GpPath,
    GpPathGradient, GpPen, GpSolidFill, GpStringFormat, LineCapRound, LineJoinRound,
    LinearGradientModeVertical, Matrix, PixelOffsetModeHalf, PointF, RectF, SmoothingModeAntiAlias,
    StringAlignment, StringAlignmentCenter, StringAlignmentFar, StringAlignmentNear,
    StringFormatFlagsLineLimit, StringFormatFlagsNoClip, StringFormatFlagsNoFitBlackBox,
    StringFormatFlagsNoWrap, StringTrimmingEllipsisCharacter, TextRenderingHintClearTypeGridFit,
    UnitPixel, WrapModeTileFlipY,
};
use windows::core::PCWSTR;

pub const BG: u32 = 0xFF07_0709;
pub const SURFACE: u32 = 0xFF10_1013;
pub const SURFACE_HI: u32 = 0xFF17_171B;
pub const SURFACE_HOVER: u32 = 0xFF22_2228;
pub const SURFACE_PRESS: u32 = 0xFF2A_2A31;
pub const BORDER: u32 = 0xFF2A_2A2F;
pub const BORDER_HI: u32 = 0xFF44_444B;
pub const TEXT: u32 = 0xFFFA_FAFA;
pub const TEXT_SOFT: u32 = 0xFFD4_D4D8;
pub const MUTED: u32 = 0xFFA1_A1A7;
pub const DIM: u32 = 0xFF71_717A;
pub const INK: u32 = 0xFF09_090B;
pub const GREEN: u32 = 0xFF4A_DE80;
pub const AMBER: u32 = 0xFFFB_BF24;
pub const RED: u32 = 0xFFF8_7171;
pub const RED_HOVER: u32 = 0xFFFC_A5A5;
pub const RED_PRESS: u32 = 0xFFEF_4444;

pub fn with_alpha(color: u32, alpha: u8) -> u32 {
    ((alpha as u32) << 24) | (color & 0x00FF_FFFF)
}

pub struct GdiplusGuard {
    token: usize,
}

impl GdiplusGuard {
    pub fn new() -> Result<Self, String> {
        let input = GdiplusStartupInput {
            GdiplusVersion: 1,
            ..Default::default()
        };
        let mut token: usize = 0;
        let mut output = GdiplusStartupOutput::default();
        let status = unsafe { GdiplusStartup(&mut token, &input, &mut output) };
        if status.0 == 0 {
            Ok(Self { token })
        } else {
            Err(format!("GDI+ startup failed (status {})", status.0))
        }
    }
}

impl Drop for GdiplusGuard {
    fn drop(&mut self) {
        unsafe {
            GdiplusShutdown(self.token);
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Align {
    Near,
    Center,
    Far,
}

impl Align {
    fn to_gdiplus(self) -> StringAlignment {
        match self {
            Align::Near => StringAlignmentNear,
            Align::Center => StringAlignmentCenter,
            Align::Far => StringAlignmentFar,
        }
    }
}

pub struct Canvas {
    g: *mut GpGraphics,
    pub scale: f32,
}

impl Canvas {
    /// # Safety
    /// `hdc` must be a valid device context for the duration of the canvas.
    pub unsafe fn new(hdc: HDC, scale: f32) -> Option<Self> {
        let mut g: *mut GpGraphics = null_mut();
        let status = unsafe { GdipCreateFromHDC(hdc, &mut g) };
        if status.0 != 0 || g.is_null() {
            return None;
        }
        unsafe {
            let _ = GdipSetSmoothingMode(g, SmoothingModeAntiAlias);
            let _ = GdipSetPixelOffsetMode(g, PixelOffsetModeHalf);
            let _ = GdipSetTextRenderingHint(g, TextRenderingHintClearTypeGridFit);
        }
        Some(Self { g, scale })
    }

    pub fn clear(&self, color: u32) {
        unsafe {
            let _ = GdipGraphicsClear(self.g, color);
        }
    }

    fn px(&self, v: f32) -> f32 {
        v * self.scale
    }

    fn solid_brush(&self, color: u32) -> *mut GpBrush {
        let mut b: *mut GpSolidFill = null_mut();
        unsafe {
            let _ = GdipCreateSolidFill(color, &mut b);
        }
        b as *mut GpBrush
    }

    fn rounded_path(&self, x: f32, y: f32, w: f32, h: f32, r: f32) -> *mut GpPath {
        let x = self.px(x);
        let y = self.px(y);
        let w = self.px(w);
        let h = self.px(h);
        let r = self.px(r).min(w / 2.0).min(h / 2.0).max(0.0);
        let mut path: *mut GpPath = null_mut();
        unsafe {
            let _ = GdipCreatePath(FillModeWinding, &mut path);
            if r <= 0.0 {
                let _ = GdipAddPathRectangle(path, x, y, w, h);
            } else {
                let d = r * 2.0;
                let _ = GdipAddPathArc(path, x, y, d, d, 180.0, 90.0);
                let _ = GdipAddPathArc(path, x + w - d, y, d, d, 270.0, 90.0);
                let _ = GdipAddPathArc(path, x + w - d, y + h - d, d, d, 0.0, 90.0);
                let _ = GdipAddPathArc(path, x, y + h - d, d, d, 90.0, 90.0);
                let _ = GdipClosePathFigure(path);
            }
        }
        path
    }

    fn add_rounded_to_path(&self, path: *mut GpPath, x: f32, y: f32, w: f32, h: f32, r: f32) {
        let x = self.px(x);
        let y = self.px(y);
        let w = self.px(w);
        let h = self.px(h);
        let r = self.px(r).min(w / 2.0).min(h / 2.0).max(0.0);
        unsafe {
            if r <= 0.0 {
                let _ = GdipAddPathRectangle(path, x, y, w, h);
            } else {
                let d = r * 2.0;
                let _ = GdipAddPathArc(path, x, y, d, d, 180.0, 90.0);
                let _ = GdipAddPathArc(path, x + w - d, y, d, d, 270.0, 90.0);
                let _ = GdipAddPathArc(path, x + w - d, y + h - d, d, d, 0.0, 90.0);
                let _ = GdipAddPathArc(path, x, y + h - d, d, d, 90.0, 90.0);
                let _ = GdipClosePathFigure(path);
            }
        }
    }

    pub fn fill_rect(&self, x: f32, y: f32, w: f32, h: f32, color: u32) {
        let brush = self.solid_brush(color);
        unsafe {
            let _ = GdipFillRectangle(
                self.g,
                brush,
                self.px(x),
                self.px(y),
                self.px(w),
                self.px(h),
            );
            if !brush.is_null() {
                let _ = GdipDeleteBrush(brush);
            }
        }
    }

    pub fn fill_rounded(&self, x: f32, y: f32, w: f32, h: f32, r: f32, color: u32) {
        let path = self.rounded_path(x, y, w, h, r);
        if path.is_null() {
            return;
        }
        let brush = self.solid_brush(color);
        unsafe {
            let _ = GdipFillPath(self.g, brush, path);
            if !brush.is_null() {
                let _ = GdipDeleteBrush(brush);
            }
            let _ = GdipDeletePath(path);
        }
    }

    pub fn add_rounded_rect(&self, path: *mut GpPath, x: f32, y: f32, w: f32, h: f32, r: f32) {
        self.add_rounded_to_path(path, x, y, w, h, r);
    }

    pub fn fill_path_color(&self, path: *mut GpPath, color: u32) {
        let brush = self.solid_brush(color);
        unsafe {
            let _ = GdipFillPath(self.g, brush, path);
            if !brush.is_null() {
                let _ = GdipDeleteBrush(brush);
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn stroke_rounded(&self, x: f32, y: f32, w: f32, h: f32, r: f32, color: u32, width: f32) {
        let path = self.rounded_path(x, y, w, h, r);
        if path.is_null() {
            return;
        }
        let mut pen: *mut GpPen = null_mut();
        unsafe {
            let _ = GdipCreatePen1(color, self.px(width), UnitPixel, &mut pen);
            if !pen.is_null() {
                let _ = GdipDrawPath(self.g, pen, path);
                let _ = GdipDeletePen(pen);
            }
            let _ = GdipDeletePath(path);
        }
    }

    pub fn fill_circle(&self, cx: f32, cy: f32, r: f32, color: u32) {
        let brush = self.solid_brush(color);
        unsafe {
            let _ = GdipFillEllipse(
                self.g,
                brush,
                self.px(cx - r),
                self.px(cy - r),
                self.px(r * 2.0),
                self.px(r * 2.0),
            );
            if !brush.is_null() {
                let _ = GdipDeleteBrush(brush);
            }
        }
    }

    pub fn stroke_circle(&self, cx: f32, cy: f32, r: f32, color: u32, width: f32) {
        let mut path: *mut GpPath = null_mut();
        unsafe {
            let _ = GdipCreatePath(FillModeWinding, &mut path);
            let _ = GdipAddPathEllipse(
                path,
                self.px(cx - r),
                self.px(cy - r),
                self.px(r * 2.0),
                self.px(r * 2.0),
            );
            let mut pen: *mut GpPen = null_mut();
            let _ = GdipCreatePen1(color, self.px(width), UnitPixel, &mut pen);
            if !pen.is_null() {
                let _ = GdipDrawPath(self.g, pen, path);
                let _ = GdipDeletePen(pen);
            }
            let _ = GdipDeletePath(path);
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn arc(
        &self,
        cx: f32,
        cy: f32,
        r: f32,
        start_deg: f32,
        sweep_deg: f32,
        color: u32,
        width: f32,
    ) {
        let mut pen: *mut GpPen = null_mut();
        unsafe {
            let _ = GdipCreatePen1(color, self.px(width), UnitPixel, &mut pen);
            if !pen.is_null() {
                let _ = GdipDrawArc(
                    self.g,
                    pen,
                    self.px(cx - r),
                    self.px(cy - r),
                    self.px(r * 2.0),
                    self.px(r * 2.0),
                    start_deg,
                    sweep_deg,
                );
                let _ = GdipDeletePen(pen);
            }
        }
    }

    pub fn line(&self, x1: f32, y1: f32, x2: f32, y2: f32, color: u32, width: f32) {
        let mut pen: *mut GpPen = null_mut();
        unsafe {
            let _ = GdipCreatePen1(color, self.px(width), UnitPixel, &mut pen);
            if !pen.is_null() {
                let _ = GdipDrawLine(
                    self.g,
                    pen,
                    self.px(x1),
                    self.px(y1),
                    self.px(x2),
                    self.px(y2),
                );
                let _ = GdipDeletePen(pen);
            }
        }
    }

    /// Draw text inside a logical-pixel rectangle. `size` is the font em size in
    /// logical pixels.
    #[allow(clippy::too_many_arguments)]
    pub fn text(
        &self,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        text: &str,
        size: f32,
        color: u32,
        bold: bool,
        align: Align,
        wrap: bool,
    ) {
        self.text_font(x, y, w, h, text, size, color, bold, align, wrap, "Segoe UI");
    }

    /// Like [`Canvas::text`], with an explicit font family and safe fallbacks.
    #[allow(clippy::too_many_arguments)]
    pub fn text_font(
        &self,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        text: &str,
        size: f32,
        color: u32,
        bold: bool,
        align: Align,
        wrap: bool,
        family: &str,
    ) {
        if text.is_empty() {
            return;
        }
        let wide: Vec<u16> = text.encode_utf16().collect();
        unsafe {
            let mut family_ptr: *mut GpFontFamily = null_mut();
            let mut candidates: Vec<&str> = Vec::new();
            match family {
                "mono" => candidates.extend(["JetBrains Mono", "Cascadia Mono", "Consolas"]),
                "sans" | "Inter" => candidates.extend(["Inter", "Inter Variable"]),
                "medium" | "semibold" => candidates.extend(["Inter", "Segoe UI Semibold"]),
                _ => {}
            }
            candidates.push("Segoe UI");
            candidates.push("Arial");
            for name in candidates {
                let wname = crate::win::wide(name);
                let status = GdipCreateFontFamilyFromName(
                    PCWSTR(wname.as_ptr()),
                    null_mut(),
                    &mut family_ptr,
                );
                if status.0 == 0 && !family_ptr.is_null() {
                    break;
                }
                family_ptr = null_mut();
            }
            if family_ptr.is_null() {
                return;
            }
            let family = family_ptr;
            let mut font: *mut GpFont = null_mut();
            let style = if bold {
                FontStyleBold.0
            } else {
                FontStyleRegular.0
            };
            let _ = GdipCreateFont(family, self.px(size), style, UnitPixel, &mut font);
            if font.is_null() {
                let _ = GdipDeleteFontFamily(family);
                return;
            }
            let mut format: *mut GpStringFormat = null_mut();
            let _ = GdipCreateStringFormat(0, 0, &mut format);
            let _ = GdipSetStringFormatAlign(format, align.to_gdiplus());
            let _ = GdipSetStringFormatLineAlign(format, StringAlignmentNear);
            if !wrap {
                let _ = GdipSetStringFormatFlags(format, StringFormatFlagsNoWrap.0);
                let _ = GdipSetStringFormatTrimming(format, StringTrimmingEllipsisCharacter);
            }
            let brush = self.solid_brush(color);
            let rect = RectF {
                X: self.px(x),
                Y: self.px(y),
                Width: self.px(w),
                Height: self.px(h),
            };
            let _ = GdipDrawString(
                self.g,
                PCWSTR(wide.as_ptr()),
                wide.len() as i32,
                font,
                &rect,
                format,
                brush as *const GpBrush,
            );
            if !brush.is_null() {
                let _ = GdipDeleteBrush(brush);
            }
            if !format.is_null() {
                let _ = GdipDeleteStringFormat(format);
            }
            let _ = GdipDeleteFont(font);
            let _ = GdipDeleteFontFamily(family);
        }
    }

    /// Single-line text with simple vertical centering inside a logical rect.
    #[allow(clippy::too_many_arguments)]
    pub fn text_v(
        &self,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        text: &str,
        size: f32,
        color: u32,
        bold: bool,
        align: Align,
    ) {
        self.text_v_font(x, y, w, h, text, size, color, bold, align, "Segoe UI");
    }

    /// Single-line vertically centered text in an explicit font family.
    #[allow(clippy::too_many_arguments)]
    pub fn text_v_font(
        &self,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        text: &str,
        size: f32,
        color: u32,
        bold: bool,
        align: Align,
        family: &str,
    ) {
        let offset = ((h - size * 1.32) / 2.0).max(0.0);
        self.text_font(
            x,
            y + offset,
            w,
            size * 1.6,
            text,
            size,
            color,
            bold,
            align,
            false,
            family,
        );
    }

    /// Clone GDI+'s shared GenericTypographic format: it removes the 1/6em
    /// default DrawString/MeasureString padding so glyphs land on the CSS box.
    fn typographic_format() -> *mut GpStringFormat {
        let mut generic: *mut GpStringFormat = null_mut();
        let mut cloned: *mut GpStringFormat = null_mut();
        unsafe {
            if GdipStringFormatGetGenericTypographic(&mut generic).0 == 0 && !generic.is_null() {
                let _ = GdipCloneStringFormat(generic, &mut cloned);
            }
        }
        cloned
    }

    pub fn fill_pixel_word(&self, x: f32, y: f32, unit: f32, color: u32, text: &str) {
        let mut path: *mut GpPath = null_mut();
        unsafe {
            let _ = GdipCreatePath(FillModeWinding, &mut path);
        }
        let mut cursor = 0u32;
        let mut max_cols = 0u32;
        for ch in text.chars() {
            let Some(glyph) = glyph(ch) else { continue };
            let gw = glyph[0].len() as u32;
            for (row, cells) in glyph.iter().enumerate() {
                for (col, on) in cells.iter().enumerate() {
                    if *on != 0 {
                        let px = x + (cursor + col as u32) as f32 * unit - 0.06 * unit;
                        let py = y + row as f32 * unit - 0.06 * unit;
                        self.add_rounded_to_path(path, px, py, unit * 1.12, unit * 1.12, 0.0);
                    }
                }
            }
            cursor += gw + 1;
            max_cols = cursor;
        }
        let _ = max_cols;
        self.fill_path_color(path, color);
        unsafe {
            let _ = GdipDeletePath(path);
        }
    }

    pub fn pixel_word_width(text: &str, unit: f32) -> f32 {
        let mut cursor = 0u32;
        for ch in text.chars() {
            if let Some(glyph) = glyph(ch) {
                cursor += glyph[0].len() as u32 + 1;
            }
        }
        cursor.saturating_sub(1) as f32 * unit
    }

    /// Brand tile: rounded dark squircle with the centered `s.` pixel monogram.
    pub fn monogram_tile(&self, x: f32, y: f32, size: f32) {
        self.fill_rounded(x, y, size, size, size * 0.24, SURFACE_HI);
        self.stroke_rounded(x, y, size, size, size * 0.24, BORDER_HI, 1.0);
        let unit = size * 0.105;
        let w = Self::pixel_word_width("s.", unit);
        let h = 5.0 * unit;
        self.fill_pixel_word(x + (size - w) / 2.0, y + (size - h) / 2.0, unit, TEXT, "s.");
    }

    pub fn checkmark(&self, cx: f32, cy: f32, size: f32, color: u32, width: f32) {
        let x0 = cx - size * 0.42;
        let y0 = cy - size * 0.02;
        let x1 = cx - size * 0.12;
        let y1 = cy + size * 0.30;
        let x2 = cx + size * 0.46;
        let y2 = cy - size * 0.34;
        self.line(x0, y0, x1, y1, color, width);
        self.line(x1, y1, x2, y2, color, width);
    }

    pub fn close_x(&self, cx: f32, cy: f32, size: f32, color: u32, width: f32) {
        let r = size / 2.0;
        self.line(cx - r, cy - r, cx + r, cy + r, color, width);
        self.line(cx + r, cy - r, cx - r, cy + r, color, width);
    }

    // ---- Path, gradient, clipping and weighted text helpers -----------------

    fn font_for(
        &self,
        size: f32,
        weight: u32,
        family: &str,
    ) -> Option<(*mut GpFont, *mut GpFontFamily)> {
        let mut candidates: Vec<(&str, bool)> = Vec::new();
        let mono = family.eq_ignore_ascii_case("mono")
            || family.eq_ignore_ascii_case("JetBrains Mono")
            || family.eq_ignore_ascii_case("Cascadia Mono");
        if mono {
            let bold = weight >= 600;
            candidates.extend([
                ("JetBrains Mono", bold),
                ("Cascadia Mono", bold),
                ("Consolas", bold),
                ("Courier New", bold),
            ]);
        } else if weight >= 600 {
            candidates.extend([
                ("Inter SemiBold", false),
                ("Inter Semi Bold", false),
                ("Inter", true),
                ("Segoe UI Semibold", false),
                ("Segoe UI", true),
                ("Arial", true),
            ]);
        } else if weight >= 500 {
            candidates.extend([
                ("Inter Medium", false),
                ("Inter", false),
                ("Segoe UI Semibold", false),
                ("Segoe UI", false),
                ("Arial", false),
            ]);
        } else {
            candidates.extend([("Inter", false), ("Segoe UI", false), ("Arial", false)]);
        }
        for (name, bold) in candidates {
            let wname = crate::win::wide(name);
            let mut family_ptr: *mut GpFontFamily = null_mut();
            let status = unsafe {
                GdipCreateFontFamilyFromName(PCWSTR(wname.as_ptr()), null_mut(), &mut family_ptr)
            };
            if status.0 != 0 || family_ptr.is_null() {
                family_ptr = null_mut();
                continue;
            }
            let mut font: *mut GpFont = null_mut();
            let style = if bold {
                FontStyleBold.0
            } else {
                FontStyleRegular.0
            };
            let _ =
                unsafe { GdipCreateFont(family_ptr, self.px(size), style, UnitPixel, &mut font) };
            if font.is_null() {
                unsafe {
                    let _ = GdipDeleteFontFamily(family_ptr);
                }
                continue;
            }
            return Some((font, family_ptr));
        }
        None
    }

    /// Draw a single, non-wrapping line of text with explicit CSS-like weight.
    #[allow(clippy::too_many_arguments)]
    pub fn text_w(
        &self,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        text: &str,
        size: f32,
        color: u32,
        weight: u32,
        align: Align,
        family: &str,
        ellipsis: bool,
    ) {
        self.text_w_scaled(
            x, y, w, h, text, size, color, weight, align, family, ellipsis, 1.0,
        );
    }

    /// As [`Canvas::text_w`], but horizontally scales glyphs around `x + 1`
    /// to approximate CSS letter-spacing / fallback-font width drift.
    #[allow(clippy::too_many_arguments)]
    pub fn text_w_scaled(
        &self,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        text: &str,
        size: f32,
        color: u32,
        weight: u32,
        align: Align,
        family: &str,
        ellipsis: bool,
        scale_x: f32,
    ) {
        if text.is_empty() {
            return;
        }
        let Some((font, family_ptr)) = self.font_for(size, weight, family) else {
            return;
        };
        let wide: Vec<u16> = text.encode_utf16().collect();
        let mut matrix: *mut Matrix = null_mut();
        unsafe {
            let format = Self::typographic_format();
            if !format.is_null() {
                let _ = GdipSetStringFormatAlign(format, align.to_gdiplus());
                let _ = GdipSetStringFormatLineAlign(format, StringAlignmentNear);
                if ellipsis {
                    let _ = GdipSetStringFormatFlags(
                        format,
                        StringFormatFlagsNoWrap.0
                            | StringFormatFlagsNoFitBlackBox.0
                            | StringFormatFlagsLineLimit.0
                            | StringFormatFlagsNoClip.0,
                    );
                    let _ = GdipSetStringFormatTrimming(format, StringTrimmingEllipsisCharacter);
                }
            }
            if (scale_x - 1.0).abs() > 0.0001 {
                let anchor = self.px(x + 1.0);
                let _ = GdipCreateMatrix2(
                    scale_x,
                    0.0,
                    0.0,
                    1.0,
                    (1.0 - scale_x) * anchor,
                    0.0,
                    &mut matrix,
                );
                if !matrix.is_null() {
                    let _ = GdipSetWorldTransform(self.g, matrix);
                }
            }
            let brush = self.solid_brush(color);
            let rect = RectF {
                X: self.px(x + if matrix.is_null() { 0.0 } else { 1.0 }),
                Y: self.px(y),
                Width: self.px(w),
                Height: self.px(h.max(size * 2.2)),
            };
            let _ = GdipDrawString(
                self.g,
                PCWSTR(wide.as_ptr()),
                wide.len() as i32,
                font,
                &rect,
                format,
                brush as *const GpBrush,
            );
            if !brush.is_null() {
                let _ = GdipDeleteBrush(brush);
            }
            if !matrix.is_null() {
                let _ = GdipResetWorldTransform(self.g);
                let _ = GdipDeleteMatrix(matrix);
            }
            if !format.is_null() {
                let _ = GdipDeleteStringFormat(format);
            }
            let _ = GdipDeleteFont(font);
            let _ = GdipDeleteFontFamily(family_ptr);
        }
    }

    /// Logical-pixel advance width of a single line of text.
    pub fn text_width(&self, text: &str, size: f32, weight: u32, family: &str) -> f32 {
        if text.is_empty() {
            return 0.0;
        }
        let Some((font, family_ptr)) = self.font_for(size, weight, family) else {
            return 0.0;
        };
        let wide: Vec<u16> = text.encode_utf16().collect();
        let mut width = 0.0f32;
        unsafe {
            let format = Self::typographic_format();
            let rect = RectF {
                X: 0.0,
                Y: 0.0,
                Width: self.px(10_000.0),
                Height: self.px(size * 4.0),
            };
            let mut bounds = RectF::default();
            let status = GdipMeasureString(
                self.g,
                PCWSTR(wide.as_ptr()),
                wide.len() as i32,
                font,
                &rect,
                format,
                &mut bounds,
                null_mut(),
                null_mut(),
            );
            if status.0 == 0 {
                width = bounds.Width / self.scale;
            }
            if !format.is_null() {
                let _ = GdipDeleteStringFormat(format);
            }
            let _ = GdipDeleteFont(font);
            let _ = GdipDeleteFontFamily(family_ptr);
        }
        width
    }

    pub fn path_new(&self) -> *mut GpPath {
        let mut path: *mut GpPath = null_mut();
        unsafe {
            let _ = GdipCreatePath(FillModeWinding, &mut path);
        }
        path
    }

    pub fn path_delete(&self, path: *mut GpPath) {
        if !path.is_null() {
            unsafe {
                let _ = GdipDeletePath(path);
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn path_arc(
        &self,
        path: *mut GpPath,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        start: f32,
        sweep: f32,
    ) {
        unsafe {
            let _ = GdipAddPathArc(
                path,
                self.px(x),
                self.px(y),
                self.px(w),
                self.px(h),
                start,
                sweep,
            );
        }
    }

    pub fn path_line(&self, path: *mut GpPath, x1: f32, y1: f32, x2: f32, y2: f32) {
        unsafe {
            let _ = GdipAddPathLine(path, self.px(x1), self.px(y1), self.px(x2), self.px(y2));
        }
    }

    pub fn path_polyline(&self, path: *mut GpPath, points: &[(f32, f32)]) {
        if points.len() < 2 {
            return;
        }
        let pts: Vec<PointF> = points
            .iter()
            .map(|&(x, y)| PointF {
                X: self.px(x),
                Y: self.px(y),
            })
            .collect();
        unsafe {
            let _ = GdipAddPathLine2(path, pts.as_ptr(), pts.len() as i32);
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn path_bezier(
        &self,
        path: *mut GpPath,
        x1: f32,
        y1: f32,
        x2: f32,
        y2: f32,
        x3: f32,
        y3: f32,
        x4: f32,
        y4: f32,
    ) {
        unsafe {
            let _ = GdipAddPathBezier(
                path,
                self.px(x1),
                self.px(y1),
                self.px(x2),
                self.px(y2),
                self.px(x3),
                self.px(y3),
                self.px(x4),
                self.px(y4),
            );
        }
    }

    pub fn path_ellipse(&self, path: *mut GpPath, cx: f32, cy: f32, rx: f32, ry: f32) {
        unsafe {
            let _ = GdipAddPathEllipse(
                path,
                self.px(cx - rx),
                self.px(cy - ry),
                self.px(rx * 2.0),
                self.px(ry * 2.0),
            );
        }
    }

    pub fn path_close(&self, path: *mut GpPath) {
        unsafe {
            let _ = GdipClosePathFigure(path);
        }
    }

    pub fn path_start_figure(&self, path: *mut GpPath) {
        unsafe {
            let _ = GdipStartPathFigure(path);
        }
    }

    pub fn fill_path(&self, path: *mut GpPath, color: u32) {
        self.fill_path_color(path, color);
    }

    pub fn stroke_path_round(&self, path: *mut GpPath, color: u32, width: f32) {
        let mut pen: *mut GpPen = null_mut();
        unsafe {
            let _ = GdipCreatePen1(color, self.px(width), UnitPixel, &mut pen);
            if !pen.is_null() {
                let _ = GdipSetPenLineCap197819(pen, LineCapRound, LineCapRound, DashCapRound);
                let _ = GdipSetPenLineJoin(pen, LineJoinRound);
                let _ = GdipDrawPath(self.g, pen, path);
                let _ = GdipDeletePen(pen);
            }
        }
    }

    pub fn stroke_path(&self, path: *mut GpPath, color: u32, width: f32) {
        let mut pen: *mut GpPen = null_mut();
        unsafe {
            let _ = GdipCreatePen1(color, self.px(width), UnitPixel, &mut pen);
            if !pen.is_null() {
                let _ = GdipDrawPath(self.g, pen, path);
                let _ = GdipDeletePen(pen);
            }
        }
    }

    pub fn line_round(&self, x1: f32, y1: f32, x2: f32, y2: f32, color: u32, width: f32) {
        let mut pen: *mut GpPen = null_mut();
        unsafe {
            let _ = GdipCreatePen1(color, self.px(width), UnitPixel, &mut pen);
            if !pen.is_null() {
                let _ = GdipSetPenLineCap197819(pen, LineCapRound, LineCapRound, DashCapRound);
                let _ = GdipDrawLine(
                    self.g,
                    pen,
                    self.px(x1),
                    self.px(y1),
                    self.px(x2),
                    self.px(y2),
                );
                let _ = GdipDeletePen(pen);
            }
        }
    }

    /// Vertical two-stop linear gradient fill.
    pub fn fill_linear_v(&self, x: f32, y: f32, w: f32, h: f32, top: u32, bottom: u32) {
        let rect = RectF {
            X: self.px(x),
            Y: self.px(y),
            Width: self.px(w),
            Height: self.px(h),
        };
        let mut brush: *mut GpLineGradient = null_mut();
        unsafe {
            let status = GdipCreateLineBrushFromRect(
                &rect,
                top,
                bottom,
                LinearGradientModeVertical,
                WrapModeTileFlipY,
                &mut brush,
            );
            if status.0 == 0 && !brush.is_null() {
                let _ = GdipFillRectangle(
                    self.g,
                    brush as *mut GpBrush,
                    self.px(x),
                    self.px(y),
                    self.px(w),
                    self.px(h),
                );
                let _ = GdipDeleteBrush(brush as *mut GpBrush);
            }
        }
    }

    /// Soft elliptical radial gradient (center color to surround color).
    #[allow(clippy::too_many_arguments)]
    pub fn fill_radial_ellipse(
        &self,
        cx: f32,
        cy: f32,
        rx: f32,
        ry: f32,
        center_color: u32,
        surround_color: u32,
    ) {
        let path = self.path_new();
        if path.is_null() {
            return;
        }
        self.path_ellipse(path, cx, cy, rx, ry);
        let mut brush: *mut GpPathGradient = null_mut();
        unsafe {
            let status = GdipCreatePathGradientFromPath(path, &mut brush);
            if status.0 == 0 && !brush.is_null() {
                let _ = GdipSetPathGradientCenterColor(brush, center_color);
                let center = PointF {
                    X: self.px(cx),
                    Y: self.px(cy),
                };
                let _ = GdipSetPathGradientCenterPoint(brush, &center);
                let surround = [surround_color];
                let mut count = 1i32;
                let _ = GdipSetPathGradientSurroundColorsWithCount(
                    brush,
                    surround.as_ptr(),
                    &mut count,
                );
                let _ = GdipFillPath(self.g, brush as *mut GpBrush, path);
                let _ = GdipDeleteBrush(brush as *mut GpBrush);
            }
        }
        self.path_delete(path);
    }

    pub fn fill_linear_h_stops(&self, x: f32, y: f32, w: f32, h: f32, stops: &[(f32, u32)]) {
        // Simple multi-stop horizontal gradient via preset blend on a GDI+ line brush.
        if stops.len() < 2 {
            return;
        }
        let rect = RectF {
            X: self.px(x),
            Y: self.px(y),
            Width: self.px(w),
            Height: self.px(h),
        };
        let mut brush: *mut GpLineGradient = null_mut();
        unsafe {
            // Horizontal mode is 0 in GDI+.
            let status = GdipCreateLineBrushFromRect(
                &rect,
                stops[0].1,
                stops[stops.len() - 1].1,
                windows::Win32::Graphics::GdiPlus::LinearGradientModeHorizontal,
                WrapModeTileFlipY,
                &mut brush,
            );
            if status.0 == 0 && !brush.is_null() {
                let colors: Vec<u32> = stops.iter().map(|s| s.1).collect();
                let positions: Vec<f32> = stops.iter().map(|s| s.0).collect();
                let _ = GdipSetLinePresetBlend(
                    brush,
                    colors.as_ptr(),
                    positions.as_ptr(),
                    colors.len() as i32,
                );
                let _ = GdipFillRectangle(
                    self.g,
                    brush as *mut GpBrush,
                    self.px(x),
                    self.px(y),
                    self.px(w),
                    self.px(h),
                );
                let _ = GdipDeleteBrush(brush as *mut GpBrush);
            }
        }
    }

    /// Natural single-line height of the selected font in logical pixels.
    pub fn line_height(&self, size: f32, weight: u32, family: &str) -> f32 {
        let Some((font, family_ptr)) = self.font_for(size, weight, family) else {
            return size * 1.35;
        };
        let mut height = 0.0f32;
        unsafe {
            let status = GdipGetFontHeight(font, self.g, &mut height);
            let _ = GdipDeleteFont(font);
            let _ = GdipDeleteFontFamily(family_ptr);
            if status.0 == 0 && height > 0.0 {
                height / self.scale
            } else {
                size * 1.35
            }
        }
    }

    /// Crisp pixel-grid `slate.` wordmark (22x5 cells). The trailing dot is drawn
    /// with its own color/alpha so it can pulse independently.
    pub fn wordmark(&self, x: f32, y: f32, cell: f32, letter_color: u32, dot_color: u32) {
        const COLS: usize = 22;
        const ROWS: usize = 5;
        let mut letters = [[false; COLS]; ROWS];
        let mut dots = [[false; COLS]; ROWS];
        let mut cursor = 0usize;
        for ch in "slate.".chars() {
            let Some(g) = glyph(ch) else { continue };
            let width = g[0].len();
            for (row, cells) in g.iter().enumerate() {
                for (col, on) in cells.iter().enumerate() {
                    if *on != 0 && row < ROWS && cursor + col < COLS {
                        if ch == '.' {
                            dots[row][cursor + col] = true;
                        } else {
                            letters[row][cursor + col] = true;
                        }
                    }
                }
            }
            cursor += width + 1;
        }
        let origin_x = (x * self.scale).round();
        let origin_y = (y * self.scale).round();
        let cell = (cell * self.scale).round().max(1.0);
        let fill = |color: u32, cells: &[[bool; COLS]; ROWS]| {
            if (color >> 24) == 0 {
                return;
            }
            let brush = self.solid_brush(color);
            if brush.is_null() {
                return;
            }
            for (row, row_cells) in cells.iter().enumerate().take(ROWS) {
                let mut col = 0;
                while col < COLS {
                    if row_cells[col] {
                        let start = col;
                        while col < COLS && row_cells[col] {
                            col += 1;
                        }
                        let w = (col - start) as f32 * cell;
                        unsafe {
                            let _ = GdipFillRectangle(
                                self.g,
                                brush,
                                origin_x + start as f32 * cell,
                                origin_y + row as f32 * cell,
                                w,
                                cell,
                            );
                        }
                    } else {
                        col += 1;
                    }
                }
            }
            unsafe {
                let _ = GdipDeleteBrush(brush);
            }
        };
        fill(letter_color, &letters);
        fill(dot_color, &dots);
    }

    pub fn clip_rounded(&self, x: f32, y: f32, w: f32, h: f32, r: f32) {
        let path = self.rounded_path(x, y, w, h, r);
        if !path.is_null() {
            unsafe {
                let _ = GdipSetClipPath(self.g, path, CombineModeReplace);
                let _ = GdipDeletePath(path);
            }
        }
    }

    pub fn clip_rect(&self, x: f32, y: f32, w: f32, h: f32) {
        unsafe {
            let _ = GdipSetClipRect(
                self.g,
                self.px(x),
                self.px(y),
                self.px(w),
                self.px(h),
                CombineModeReplace,
            );
        }
    }

    pub fn clip_rect_intersect(&self, x: f32, y: f32, w: f32, h: f32) {
        unsafe {
            let _ = GdipSetClipRect(
                self.g,
                self.px(x),
                self.px(y),
                self.px(w),
                self.px(h),
                CombineModeIntersect,
            );
        }
    }

    pub fn clip_rounded_intersect(&self, x: f32, y: f32, w: f32, h: f32, r: f32) {
        let path = self.rounded_path(x, y, w, h, r);
        if !path.is_null() {
            unsafe {
                let _ = GdipSetClipPath(self.g, path, CombineModeIntersect);
                let _ = GdipDeletePath(path);
            }
        }
    }

    pub fn reset_clip(&self) {
        unsafe {
            let _ = GdipResetClip(self.g);
        }
    }
}

impl Drop for Canvas {
    fn drop(&mut self) {
        if !self.g.is_null() {
            unsafe {
                let _ = GdipDeleteGraphics(self.g);
            }
        }
    }
}

/// 5-row pixel glyph table matching `scripts/build-brand.mjs` and the app brand.
fn glyph(ch: char) -> Option<&'static [&'static [u8]]> {
    const S: &[&[u8]] = &[
        &[0, 1, 1, 1],
        &[1, 0, 0, 0],
        &[1, 1, 1, 1],
        &[0, 0, 0, 1],
        &[1, 1, 1, 1],
    ];
    const L: &[&[u8]] = &[&[1], &[1], &[1], &[1], &[1]];
    const A: &[&[u8]] = &[
        &[1, 1, 1, 0],
        &[0, 0, 0, 1],
        &[1, 1, 1, 1],
        &[1, 0, 0, 1],
        &[1, 1, 1, 0],
    ];
    const T: &[&[u8]] = &[&[1, 0, 0], &[1, 0, 0], &[1, 1, 1], &[1, 0, 0], &[0, 1, 1]];
    const E: &[&[u8]] = &[
        &[1, 1, 1, 0],
        &[1, 0, 0, 1],
        &[1, 1, 1, 1],
        &[1, 0, 0, 0],
        &[0, 1, 1, 1],
    ];
    const DOT: &[&[u8]] = &[&[0], &[0], &[0], &[0], &[1]];
    match ch.to_ascii_lowercase() {
        's' => Some(S),
        'l' => Some(L),
        'a' => Some(A),
        't' => Some(T),
        'e' => Some(E),
        '.' => Some(DOT),
        _ => None,
    }
}
