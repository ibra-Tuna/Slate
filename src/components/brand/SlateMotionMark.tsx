import { useEffect, useRef, useState } from 'react';
import { THEME_CHANGE_EVENT } from '../../design/applyAppearance';
import { BRAND } from '../../design/brand';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { readThemePalette, type ThemePalette } from './palette';
import {
  CASCADE_DURATION,
  MONOGRAM_DURATION,
  renderCascade,
  renderMonogram,
  type SlateMotionPreset,
} from './slateMotion';
import { Wordmark } from './Wordmark';
import styles from './SlateMotionMark.module.css';

export interface SlateMotionMarkProps {
  className?: string;
  /** Height of the static Wordmark fallback, in CSS px. */
  fallbackHeight?: number;
  /** Runs the authored period-dot pulse while a reply streams. */
  isStreamingPulse?: boolean;
  /** Accessible name for the mark (the static Wordmark uses the same label). */
  label?: string;
  /** Authored hero preset. Defaults to the shipping monogram; cascade is an optional preset. */
  preset?: SlateMotionPreset;
}

/**
 * Authored brand-mark hero: a compact canvas port of the brand/motion reference.
 *
 * - `monogram` (default) is a 3.1 s one-shot; `cascade` (Pixel Cascade) is a 2.6 s one-shot.
 *   The rAF loop stops once the intro completes and only resumes for the authored period-dot
 *   pulse while `isStreamingPulse` is true (or when the tab becomes visible).
 * - Colours resolve from the live theme tokens (`--ink-rgb`, `--muted-rgb`) and re-read on
 *   theme changes, so all 12 themes tint the mark correctly.
 * - Reduced motion (`html[data-motion]` or OS, unless `data-motion="full"`) and missing 2D
 *   canvas render the static Wordmark with no animation frame running.
 */
export function SlateMotionMark({
  className,
  fallbackHeight = 56,
  isStreamingPulse = false,
  label = BRAND.wordmark,
  preset = 'monogram',
}: SlateMotionMarkProps) {
  const reduced = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [unsupported, setUnsupported] = useState(false);
  const streamingRef = useRef(isStreamingPulse);
  const controllerRef = useRef<{ wake: () => void } | null>(null);
  const fallback = reduced || unsupported;

  useEffect(() => {
    streamingRef.current = isStreamingPulse;
    if (isStreamingPulse) controllerRef.current?.wake();
  }, [isStreamingPulse]);

  useEffect(() => {
    if (fallback) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let context: CanvasRenderingContext2D | null = null;
    try {
      context = canvas.getContext('2d');
    } catch {
      context = null;
    }
    if (!context) {
      setUnsupported(true);
      return;
    }
    const ctx = context;
    const root = document.documentElement;
    const render = preset === 'cascade' ? renderCascade : renderMonogram;
    const duration = preset === 'cascade' ? CASCADE_DURATION : MONOGRAM_DURATION;
    let elapsed = 0;
    let raf: number | null = null;
    let lastTs: number | null = null;
    let width = 0;
    let height = 0;
    let palette: ThemePalette = readThemePalette(root);
    let paused = Boolean(document.hidden) || root.hasAttribute('data-anim-paused');

    const draw = () => {
      if (width <= 0 || height <= 0) return;
      render(ctx, width, height, elapsed, { palette, isStreamingPulse: streamingRef.current });
    };

    const shouldAnimate = () => elapsed < duration || streamingRef.current;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pixelW = Math.max(1, Math.round(rect.width * dpr));
      const pixelH = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      width = rect.width;
      height = rect.height;
      draw();
    };

    const tick = (now: number) => {
      raf = null;
      if (paused || !shouldAnimate()) return;
      if (lastTs == null) lastTs = now;
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      elapsed += dt;
      draw();
      if (shouldAnimate()) raf = requestAnimationFrame(tick);
    };

    const wake = () => {
      if (paused || raf != null || !shouldAnimate()) return;
      lastTs = null;
      raf = requestAnimationFrame(tick);
    };

    const syncPaused = () => {
      const next = Boolean(document.hidden) || root.hasAttribute('data-anim-paused');
      if (next === paused) return;
      paused = next;
      if (paused) {
        if (raf != null) {
          cancelAnimationFrame(raf);
          raf = null;
        }
      } else {
        resize();
        wake();
      }
    };

    const onTheme = () => {
      palette = readThemePalette(root);
      draw();
    };

    const observer = new MutationObserver(() => {
      onTheme();
      syncPaused();
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-tone', 'data-anim-paused'] });
    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
    resizeObserver?.observe(canvas);
    window.addEventListener('resize', resize);
    window.addEventListener(THEME_CHANGE_EVENT, onTheme);
    window.addEventListener('focus', syncPaused);
    document.addEventListener('visibilitychange', syncPaused);

    resize();
    if (paused) draw();
    else wake();

    const controller = { wake };
    controllerRef.current = controller;
    return () => {
      if (raf != null) cancelAnimationFrame(raf);
      resizeObserver?.disconnect();
      observer.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener(THEME_CHANGE_EVENT, onTheme);
      window.removeEventListener('focus', syncPaused);
      document.removeEventListener('visibilitychange', syncPaused);
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [fallback, preset]);

  return (
    <div
      className={[styles.root, className].filter(Boolean).join(' ')}
      role="img"
      aria-label={label}
      data-slate-mark={fallback ? 'wordmark' : 'canvas'}
    >
      {fallback
        ? <Wordmark height={fallbackHeight} className={styles.fallback} />
        : <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />}
    </div>
  );
}
