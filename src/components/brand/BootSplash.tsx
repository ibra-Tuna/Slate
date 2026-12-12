import { useEffect, useRef, useState } from 'react';
import { BRAND } from '../../design/brand';
import { bootPalette, drawBootFrame, drawBootStill } from './bootMark';
import s from './Brand.module.css';

/** Intro (cipher decode) then the loading wave. Matches the prototype's 4.2 s sequence. */
const TOTAL_MS = 4200;
const CROSS_MS = 550;
const CROSS_AT = 2550;
const FADE_MS = 800;

type Phase = 'run' | 'out' | 'gone';

/**
 * Boot intro taken from the workspace prototype: the dot-matrix wordmark decodes out of
 * quantized noise, crossfades into the ambient wave, and a hairline progress bar fills.
 * Click or press any key to skip; reduced motion gets a static mark and a quick fade.
 */
export function BootSplash({ reduced, onDone }: { reduced: boolean; onDone?: () => void }) {
  const [phase, setPhase] = useState<Phase>('run');
  const [done, setDone] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const pctRef = useRef<HTMLSpanElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);
  const ending = useRef(false);

  useEffect(() => {
    if (done) { onDone?.(); return; }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const palette = bootPalette();
    const start = performance.now();
    let raf = 0;
    let fadeTimer = 0;

    const finish = (fade: number) => {
      if (ending.current) return;
      ending.current = true;
      cancelAnimationFrame(raf);
      setPhase('out');
      fadeTimer = window.setTimeout(() => setDone(true), fade);
    };

    if (reduced) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawBootStill(ctx, rect.width, rect.height, palette);
      if (barRef.current) barRef.current.style.width = '100%';
      if (pctRef.current) pctRef.current.textContent = '100%';
      fadeTimer = window.setTimeout(() => finish(FADE_MS), 500);
    } else {
      const frame = (now: number) => {
        const elapsed = now - start;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const rect = canvas.getBoundingClientRect();
        const w = Math.max(1, rect.width);
        const h = Math.max(1, rect.height);
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        const t = elapsed / 1000;
        const cross = Math.min(1, Math.max(0, (elapsed - CROSS_AT) / CROSS_MS));
        if (cross < 1) {
          ctx.save();
          ctx.globalAlpha = 1 - cross;
          drawBootFrame(ctx, w, h, Math.min(t, 2.69), palette, 'glitch');
          ctx.restore();
        }
        if (cross > 0) {
          ctx.save();
          ctx.globalAlpha = cross;
          drawBootFrame(ctx, w, h, (t % 3.2), palette, 'ripple');
          ctx.restore();
        }
        const pct = Math.min(100, Math.round((elapsed / TOTAL_MS) * 100));
        if (barRef.current) barRef.current.style.width = `${pct}%`;
        if (pctRef.current) pctRef.current.textContent = `${pct}%`;
        if (statusRef.current && elapsed >= 2700) statusRef.current.textContent = 'Loading workspace';
        if (elapsed >= TOTAL_MS) { finish(FADE_MS); return; }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    }

    const skip = () => finish(reduced ? 0 : 260);
    window.addEventListener('pointerdown', skip, { once: true });
    window.addEventListener('keydown', skip, { once: true });
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(fadeTimer);
      window.removeEventListener('pointerdown', skip);
      window.removeEventListener('keydown', skip);
    };
  }, [done, reduced, onDone]);

  if (done) return null;
  return (
    <div className={s.boot} data-phase={phase === 'out' ? 'out' : undefined} role="status" aria-live="polite" aria-label="Slate is starting">
      <div className={s.bootInner}>
        <div className={s.bootCanvasWrap}>
          <canvas ref={canvasRef} className={s.bootCanvas} aria-hidden="true" />
        </div>
        <p className={s.bootKicker}>{BRAND.tagline}</p>
        <span className={s.bootProgress} aria-hidden="true"><span ref={barRef} /></span>
        <p className={s.bootStatus}>
          <span ref={statusRef}>Preparing</span>
          <span ref={pctRef}>0%</span>
        </p>
      </div>
      <span className={s.bootSkip}>Click or press any key to skip</span>
    </div>
  );
}
