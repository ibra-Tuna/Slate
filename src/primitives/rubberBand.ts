export interface RubberBandOptions {
  /** Fraction of distance past the bound that becomes visible overshoot. */
  resistance?: number;
  /** Hard cap on visible overshoot in px. */
  maxOvershoot?: number;
}

export interface RubberBandResult {
  /** Hard-clamped value: always safe to commit to layout/state. */
  value: number;
  /** Extra visual offset beyond the bound (signed, capped); 0 inside bounds. */
  overshoot: number;
}

/**
 * Elastic overscroll past a bound. Layout/state always gets `value`; only the visual handle
 * uses `overshoot` while dragging and springs back to 0 on release.
 */
export function rubberBand(
  raw: number,
  min: number,
  max: number,
  { resistance = 0.25, maxOvershoot = 14 }: RubberBandOptions = {},
): RubberBandResult {
  if (raw < min) {
    return { value: min, overshoot: -Math.min(maxOvershoot, (min - raw) * resistance) };
  }
  if (raw > max) {
    return { value: max, overshoot: Math.min(maxOvershoot, (raw - max) * resistance) };
  }
  return { value: raw, overshoot: 0 };
}
