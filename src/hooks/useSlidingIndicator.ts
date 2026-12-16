import { useLayoutEffect, useRef, useState } from 'react';

export interface IndicatorBox { x: number; w: number }

/** Measures the active `[data-sliding-item]` inside the container for a gliding pill indicator. */
export function useSlidingIndicator<T extends HTMLElement>(activeIndex: number) {
  const containerRef = useRef<T>(null);
  const [box, setBox] = useState<IndicatorBox | null>(null);
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const items = el.querySelectorAll<HTMLElement>('[data-sliding-item]');
      const item = items[activeIndex];
      if (!item) { setBox(null); return; }
      const cr = el.getBoundingClientRect();
      const ir = item.getBoundingClientRect();
      const next = { x: ir.left - cr.left + el.scrollLeft, w: ir.width };
      setBox(prev => (prev && Math.abs(prev.x - next.x) < 0.5 && Math.abs(prev.w - next.w) < 0.5 ? prev : next));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [activeIndex]);
  return { containerRef, box };
}
