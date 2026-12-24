//! Pure numeric helpers for the installer UI: easing, animation curves and
//! backend-progress mapping. Kept free of Win32 so they can be unit-tested.

pub fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

pub fn clamp01(v: f32) -> f32 {
    v.clamp(0.0, 1.0)
}

fn bezier_component(u: f32, a: f32, b: f32) -> f32 {
    let inv = 1.0 - u;
    3.0 * inv * inv * u * a + 3.0 * inv * u * u * b + u * u * u
}

/// CSS cubic-bezier(x1, y1, x2, y2) evaluated at progress `x`.
pub fn cubic_bezier(x: f32, x1: f32, y1: f32, x2: f32, y2: f32) -> f32 {
    let x = clamp01(x);
    if x <= 0.0 {
        return 0.0;
    }
    if x >= 1.0 {
        return 1.0;
    }
    let mut lo = 0.0f32;
    let mut hi = 1.0f32;
    let mut u = x;
    for _ in 0..20 {
        let sample = bezier_component(u, x1, x2);
        if sample < x {
            lo = u;
        } else {
            hi = u;
        }
        u = (lo + hi) * 0.5;
    }
    bezier_component(u, y1, y2)
}

/// Slate `--si-ease-out`: cubic-bezier(0.25, 1, 0.5, 1).
pub fn ease_out(t: f32) -> f32 {
    cubic_bezier(t, 0.25, 1.0, 0.5, 1.0)
}

/// Wordmark dot opacity for the 2.4s pulse (1 -> 0.25 at 72% -> 1).
pub fn wordmark_pulse(t_secs: f32) -> f32 {
    let p = (t_secs.rem_euclid(2.4)) / 2.4;
    if p < 0.55 {
        1.0
    } else if p < 0.72 {
        lerp(1.0, 0.25, ease_out((p - 0.55) / 0.17))
    } else {
        lerp(0.25, 1.0, ease_out((p - 0.72) / 0.28))
    }
}

/// One cell of the 3x3 pixel spinner: keyframes 0% = 1, 12.5% = .62,
/// 25% = .36, 40%..100% = .18 (linear).
pub fn spinner_opacity(phase: f32) -> f32 {
    let p = phase.rem_euclid(1.0);
    if p <= 0.125 {
        lerp(1.0, 0.62, p / 0.125)
    } else if p <= 0.25 {
        lerp(0.62, 0.36, (p - 0.125) / 0.125)
    } else if p <= 0.40 {
        lerp(0.36, 0.18, (p - 0.25) / 0.15)
    } else {
        0.18
    }
}

/// Animation phase of cell `index` (0..8) given the negative CSS delays
/// c1 = -1s, c2 = -.875s, ... c8 = -.125s.
pub fn spinner_cell_phase(t_secs: f32, index: usize) -> f32 {
    const OFFSETS: [f32; 8] = [1.0, 0.875, 0.75, 0.625, 0.5, 0.375, 0.25, 0.125];
    (t_secs + OFFSETS[index.min(7)]).rem_euclid(1.0)
}

/// Map the backend install fraction (0..1) to a 5-step stage index.
pub fn install_step(frac: f32) -> u8 {
    let thresholds = [0.12f32, 0.28, 0.58, 0.82];
    let extra = thresholds.iter().filter(|t| frac >= **t).count() as u8;
    (1 + extra).min(5)
}

/// Map the backend uninstall fraction (0..1) to a 4-step stage index.
pub fn uninstall_step(frac: f32) -> u8 {
    let thresholds = [0.22f32, 0.40, 0.68];
    let extra = thresholds.iter().filter(|t| frac >= **t).count() as u8;
    (1 + extra).min(4)
}

/// Global progress for the real install phase (the optional WebView2
/// bootstrapper owns the first 8%).
pub fn install_global_progress(frac: f32) -> f32 {
    0.08 + 0.92 * clamp01(frac)
}

pub fn percent(frac: f32) -> u8 {
    (clamp01(frac) * 100.0).round() as u8
}

/// Multiply a color's alpha channel by `factor` (for opacity: .55/.65 etc.).
pub fn fade(color: u32, factor: f32) -> u32 {
    let alpha = ((color >> 24) & 0xFF) as f32;
    let next = (alpha * clamp01(factor)).round().clamp(0.0, 255.0) as u32;
    (color & 0x00FF_FFFF) | (next << 24)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn easing_hits_endpoints_and_is_monotonic() {
        assert_eq!(ease_out(0.0), 0.0);
        assert_eq!(ease_out(1.0), 1.0);
        let mut last = 0.0;
        for i in 0..=20 {
            let v = ease_out(i as f32 / 20.0);
            assert!(v >= last - 1e-6);
            last = v;
        }
    }

    #[test]
    fn wordmark_pulse_matches_keyframes() {
        assert!((wordmark_pulse(0.0) - 1.0).abs() < 1e-4);
        assert!((wordmark_pulse(2.4 * 0.55) - 1.0).abs() < 1e-4);
        assert!((wordmark_pulse(2.4 * 0.72) - 0.25).abs() < 1e-4);
        assert!((wordmark_pulse(2.4 * 0.999) - 1.0).abs() < 0.02);
    }

    #[test]
    fn spinner_opacity_matches_keyframes() {
        assert!((spinner_opacity(0.0) - 1.0).abs() < 1e-4);
        assert!((spinner_opacity(0.125) - 0.62).abs() < 1e-4);
        assert!((spinner_opacity(0.25) - 0.36).abs() < 1e-4);
        assert!((spinner_opacity(0.40) - 0.18).abs() < 1e-4);
        assert!((spinner_opacity(0.75) - 0.18).abs() < 1e-4);
        let phases: Vec<f32> = (0..8).map(|i| spinner_cell_phase(0.0, i)).collect();
        assert!((phases[0] - 0.0).abs() < 1e-4);
        assert!((phases[1] - 0.875).abs() < 1e-4);
        assert!((phases[7] - 0.125).abs() < 1e-4);
    }

    #[test]
    fn backend_progress_maps_to_five_and_four_steps() {
        assert_eq!(install_step(0.0), 1);
        assert_eq!(install_step(0.04), 1);
        assert_eq!(install_step(0.12), 2);
        assert_eq!(install_step(0.28), 3);
        assert_eq!(install_step(0.58), 4);
        assert_eq!(install_step(0.82), 5);
        assert_eq!(install_step(1.0), 5);

        assert_eq!(uninstall_step(0.08), 1);
        assert_eq!(uninstall_step(0.22), 2);
        assert_eq!(uninstall_step(0.40), 3);
        assert_eq!(uninstall_step(0.68), 4);
        assert_eq!(uninstall_step(1.0), 4);

        assert!((install_global_progress(0.0) - 0.08).abs() < 1e-6);
        assert!((install_global_progress(1.0) - 1.0).abs() < 1e-6);
        assert_eq!(percent(0.1168), 12);
        assert_eq!(percent(1.0), 100);
    }

    #[test]
    fn fade_multiplies_alpha() {
        assert_eq!(fade(0xFFFAFAFA, 0.5), 0x80FAFAFA);
        assert_eq!(fade(0x1AFFFFFF, 0.5), 0x0DFFFFFF);
    }
}
