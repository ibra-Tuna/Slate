import { describe, expect, it } from 'vitest';
import { HOVER_INTENT_MS, inSafeCorridor, pointInPolygon, safePolygon } from './safePolygon';

const target = { left: 100, top: 100, right: 200, bottom: 160 };

describe('safe polygon pointer corridor', () => {
  it('uses a ~50ms hover intent delay', () => {
    expect(HOVER_INTENT_MS).toBeGreaterThanOrEqual(40);
    expect(HOVER_INTENT_MS).toBeLessThanOrEqual(70);
  });

  it('builds a simple polygon from the pointer plus the target four corners', () => {
    const polygon = safePolygon({ x: 0, y: 0 }, target);
    expect(polygon.length).toBe(4);
    // Diagonal path from the pointer to the far corner stays inside the corridor.
    expect(pointInPolygon({ x: 75, y: 60 }, polygon)).toBe(true);
    expect(pointInPolygon({ x: 40, y: 50 }, polygon)).toBe(true);
    // A point on the opposite side of the pointer is outside the wedge.
    expect(pointInPolygon({ x: 40, y: -40 }, polygon)).toBe(false);
  });

  it('covers all four diagonals and treats points inside the target as safe', () => {
    expect(inSafeCorridor({ x: 150, y: 130 }, { x: 0, y: 0 }, target)).toBe(true);
    expect(inSafeCorridor({ x: 60, y: 190 }, { x: 0, y: 300 }, target)).toBe(true);
    expect(inSafeCorridor({ x: 40, y: 40 }, { x: 0, y: 300 }, target)).toBe(false);
  });

  it('handles a pointer already inside the target or a zero-size rect', () => {
    const inside = safePolygon({ x: 150, y: 130 }, target);
    expect(inside.length).toBe(4);
    expect(pointInPolygon({ x: 150, y: 130 }, inside)).toBe(true);
    const degenerate = { left: 10, top: 10, right: 10, bottom: 10 };
    expect(safePolygon({ x: 0, y: 0 }, degenerate).length).toBeLessThanOrEqual(3);
    expect(inSafeCorridor({ x: 10, y: 10 }, { x: 0, y: 0 }, degenerate)).toBe(true);
    expect(inSafeCorridor({ x: 5, y: 5 }, { x: 0, y: 0 }, degenerate)).toBe(false);
  });
});
