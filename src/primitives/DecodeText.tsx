import { useEffect, useState } from 'react';
import { prefersReducedMotion } from '../lib/motionPref';

const GLYPHS = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#%&';

/**
 * Short decode-on-mount for a single headline. The visual text scrambles and settles; the
 * caller keeps the real string on an `aria-label`, so assistive tech never hears noise.
 * Reduced motion and tests get the settled string immediately; rAF is cancelled on unmount
 * or text change.
 */
export function DecodeText({ text, className }: { text: string; className?: string }) {
  const [shown, setShown] = useState(text);
  useEffect(() => {
    if (import.meta.env.MODE === 'test' || prefersReducedMotion()) { setShown(text); return; }
    let raf = 0;
    const start = performance.now();
    const duration = 420;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const reveal = Math.floor(p * text.length);
      setShown(text.split('').map((ch, i) => (
        ch === ' ' || i < reveal ? ch : GLYPHS[(i + Math.floor(now / 45)) % GLYPHS.length]
      )).join(''));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    setShown(text.split('').map((ch, i) => (ch === ' ' ? ch : GLYPHS[i % GLYPHS.length])).join(''));
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text]);
  return <span className={className} aria-hidden="true">{shown}</span>;
}
