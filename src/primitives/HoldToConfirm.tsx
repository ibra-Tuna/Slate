import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { Button } from './Button';
import s from './HoldToConfirm.module.css';

export interface HoldToConfirmProps {
  label: string;
  onConfirm: () => void;
  /** How long the press must be held. */
  holdMs?: number;
  describedBy?: string;
  autoFocus?: boolean;
}

/**
 * Deliberate two-step confirmation for actions that cannot be undone: press and hold (pointer
 * or Space/Enter) until the fill completes; releasing early resets it. The button keeps its
 * verb as the accessible name, so it reads as "Delete" rather than "Hold to delete".
 */
export function HoldToConfirm({ label, onConfirm, holdMs = 650, describedBy, autoFocus }: HoldToConfirmProps) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const done = useRef(false);

  const stop = useCallback(() => {
    if (timer.current !== undefined) { window.clearTimeout(timer.current); timer.current = undefined; }
    setHolding(false);
  }, []);

  const begin = () => {
    if (timer.current !== undefined || done.current) return;
    setHolding(true);
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      done.current = true;
      setHolding(false);
      onConfirm();
    }, holdMs);
  };

  useEffect(() => () => { if (timer.current !== undefined) window.clearTimeout(timer.current); }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    begin();
  };
  const onKeyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); stop(); }
  };
  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    begin();
  };

  return (
    <Button
      variant="danger"
      className={s.hold}
      style={{ '--hold-ms': `${holdMs}ms` } as CSSProperties}
      data-holding={holding ? '' : undefined}
      aria-describedby={describedBy}
      autoFocus={autoFocus}
      onPointerDown={onPointerDown}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={stop}
    >
      <span className={s.fill} aria-hidden="true" />
      <span className={s.label}>{label}</span>
    </Button>
  );
}
