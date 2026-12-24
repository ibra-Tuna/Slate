import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { prefersReducedMotion } from '../lib/motionPref';
import { rubberBand } from './rubberBand';
import s from './Splitter.module.css';

export interface SplitterProps {
  orientation: 'vertical' | 'horizontal';
  value: number;
  min: number;
  max: number;
  /** Live value, called at most once per animation frame while dragging. */
  onChange: (v: number) => void;
  /** Final value on release; defaults to `onChange`. Persist widths here, not per frame. */
  onCommit?: (v: number) => void;
  /** Double-click / Enter resets (to the token default). */
  onReset: () => void;
  label: string;
  /** Dragging toward the start (left/up) grows the panel (inspector, terminal). */
  invert?: boolean;
  step?: number;
  className?: string;
}

/** role="separator", focusable, keyboard-resizable: arrows ±16px, Home/End, Enter resets (§5.13). */
export function Splitter({ orientation, value, min, max, onChange, onCommit, onReset, label, invert, step = 16, className }: SplitterProps) {
  const [dragging, setDragging] = useState(false);
  const [overshoot, setOvershoot] = useState(0);
  const start = useRef<{ pos: number; value: number } | null>(null);
  const frame = useRef(0);
  const pending = useRef<number | null>(null);
  const pendingOvershoot = useRef(0);
  const last = useRef<number | null>(null);
  const commit = onCommit ?? onChange;
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const sign = invert ? -1 : 1;

  const stopFrame = () => {
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = 0;
  };

  // A drag can end with the pointer outside the window (or the node unmounted): never leave
  // the resize cursor or a queued frame behind.
  useEffect(() => () => {
    stopFrame();
    delete document.documentElement.dataset.resizing;
  }, []);

  const flush = () => {
    frame.current = 0;
    const v = pending.current;
    const o = pendingOvershoot.current;
    pending.current = null;
    pendingOvershoot.current = 0;
    if (v === null) return;
    last.current = v;
    setOvershoot(o);
    onChange(v);
  };

  const finish = () => {
    if (!start.current) return;
    stopFrame();
    const v = pending.current ?? last.current;
    pending.current = null;
    pendingOvershoot.current = 0;
    last.current = null;
    start.current = null;
    setDragging(false);
    setOvershoot(0);
    delete document.documentElement.dataset.resizing;
    if (v !== null) commit(v);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    start.current = { pos: orientation === 'vertical' ? e.clientX : e.clientY, value };
    last.current = null;
    pendingOvershoot.current = 0;
    setOvershoot(0);
    document.documentElement.dataset.resizing = orientation;
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    const pos = orientation === 'vertical' ? e.clientX : e.clientY;
    const raw = start.current.value + sign * (pos - start.current.pos);
    if (prefersReducedMotion()) {
      pending.current = clamp(raw);
      pendingOvershoot.current = 0;
    } else {
      const r = rubberBand(raw, min, max);
      pending.current = r.value;
      pendingOvershoot.current = r.overshoot;
    }
    if (!frame.current) frame.current = requestAnimationFrame(flush);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const grow = orientation === 'vertical' ? (invert ? 'ArrowLeft' : 'ArrowRight') : (invert ? 'ArrowUp' : 'ArrowDown');
    const shrink = orientation === 'vertical' ? (invert ? 'ArrowRight' : 'ArrowLeft') : (invert ? 'ArrowDown' : 'ArrowUp');
    let next: number | null = null;
    if (e.key === grow) next = value + step;
    else if (e.key === shrink) next = value - step;
    else if (e.key === 'Home') next = min;
    else if (e.key === 'End') next = max;
    else if (e.key === 'Enter') { e.preventDefault(); onReset(); return; }
    if (next === null) return;
    e.preventDefault();
    const v = clamp(next);
    onChange(v);
    if (onCommit) onCommit(v);
  };

  const visualOffset = sign * overshoot;
  const transform = visualOffset
    ? (orientation === 'vertical' ? `translateX(${visualOffset}px)` : `translateY(${visualOffset}px)`)
    : undefined;

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={orientation}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuetext={`${Math.round(value)} pixels`}
      data-dragging={dragging ? '' : undefined}
      data-overscroll={overshoot ? '' : undefined}
      style={transform ? { transform } : undefined}
      className={[s.splitter, s[orientation], className].filter(Boolean).join(' ')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  );
}
