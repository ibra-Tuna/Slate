import { describe, expect, it } from 'vitest';
import { rubberBand } from './rubberBand';

describe('rubberBand', () => {
  it('passes values inside the bounds through untouched', () => {
    expect(rubberBand(300, 240, 420)).toEqual({ value: 300, overshoot: 0 });
    expect(rubberBand(240, 240, 420)).toEqual({ value: 240, overshoot: 0 });
    expect(rubberBand(420, 240, 420)).toEqual({ value: 420, overshoot: 0 });
  });

  it('resists overshoot past either bound and hard-clamps the committed value', () => {
    expect(rubberBand(460, 240, 420)).toEqual({ value: 420, overshoot: 10 });
    expect(rubberBand(200, 240, 420)).toEqual({ value: 240, overshoot: -10 });
  });

  it('caps visible overshoot and honours custom options', () => {
    expect(rubberBand(10_000, 240, 420)).toEqual({ value: 420, overshoot: 14 });
    expect(rubberBand(10_000, 240, 420, { resistance: 0.35, maxOvershoot: 24 })).toEqual({ value: 420, overshoot: 24 });
    expect(rubberBand(-10_000, 240, 420)).toEqual({ value: 240, overshoot: -14 });
  });
});
