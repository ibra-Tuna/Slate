import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { m } from 'motion/react';
import { AnimatedIcon } from '../design/icons/AnimatedIcon';
import { prefersReducedMotion } from '../lib/motionPref';
import { Button } from './Button';
import s from './HoldToConfirm.module.css';

export interface HoldToConfirmProps {
  label: string;
  onConfirm: () => void;
  /** How long the press must be held. */
  holdMs?: number;
  /** Label shown in the in-place success state before `onConfirm` settles. */
  successLabel?: string;
  describedBy?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  /** Called after a short click so the dialog can make its hold hint stand out (CODE-94). */
  onNudge?: () => void;
}

/** Time the success morph stays on screen before the store settles. */
const SUCCESS_MS = 200;

/**
 * Deliberate two-step confirmation for actions that cannot be undone: press and hold (pointer
 * or Space/Enter) until the fill completes; releasing early drains the fill back to zero. On
 * completion the button morphs in place to a check + success label, then confirms (instantly
 * under reduced motion). The button keeps its verb as the accessible name, so it reads as
 * "Delete" rather than "Hold to delete". A faded sweeping bar inside the button is the visual
 * hold hint (no external "hold to confirm" text).
 */
export function HoldToConfirm({ label, onConfirm, holdMs = 650, successLabel = 'Done', describedBy, autoFocus, disabled = false, onNudge }: HoldToConfirmProps) {
  const [holding, setHolding] = useState(false);
  const [success, setSuccess] = useState(false);
  const [armed, setArmed] = useState(false);
  const holdTimer = useRef<number | undefined>(undefined);
  const successTimer = useRef<number | undefined>(undefined);
  const done = useRef(false);
  const attemptedHold = useRef(false);

  const clearTimers = useCallback(() => {
    if (holdTimer.current !== undefined) { window.clearTimeout(holdTimer.current); holdTimer.current = undefined; }
    if (successTimer.current !== undefined) { window.clearTimeout(successTimer.current); successTimer.current = undefined; }
  }, []);

  const stop = useCallback(() => {
    if (holdTimer.current !== undefined) {
      window.clearTimeout(holdTimer.current);
      holdTimer.current = undefined;
      setHolding(false);
    }
  }, []);

  const begin = () => {
    if (disabled || done.current || holdTimer.current !== undefined || successTimer.current !== undefined) return;
    attemptedHold.current = true;
    setHolding(true);
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = undefined;
      done.current = true;
      setHolding(false);
      setSuccess(true);
      if (prefersReducedMotion()) {
        onConfirm();
        return;
      }
      successTimer.current = window.setTimeout(() => {
        successTimer.current = undefined;
        onConfirm();
      }, SUCCESS_MS);
    }, holdMs);
  };

  useEffect(() => clearTimers, [clearTimers]);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (e.repeat) return;
    begin();
  };
  const onKeyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); stop(); }
  };
  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (disabled || e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    begin();
  };
  // Assistive technology sends a plain click (event.detail === 0): the first one arms a
  // second-click confirmation, the next confirms. A short mouse/key click only nudges.
  const onClick = () => {
    if (disabled || done.current) return;
    const atClick = attemptedHold.current === false;
    attemptedHold.current = false;
    if (atClick) {
      if (armed) {
        done.current = true;
        setArmed(false);
        onConfirm();
      } else {
        setArmed(true);
      }
      return;
    }
    if (!success) onNudge?.();
  };

  return (
    <Button
      variant="danger"
      className={s.hold}
      style={{ '--hold-ms': `${holdMs}ms` } as CSSProperties}
      data-holding={holding ? '' : undefined}
      data-success={success ? '' : undefined}
      data-armed={armed ? '' : undefined}
      data-hold-confirm=""
      disabled={disabled || success}
      aria-describedby={describedBy}
      autoFocus={autoFocus}
      onPointerDown={onPointerDown}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onClick={onClick}
      onBlur={stop}
    >
      <span className={s.fill} data-hold-fill="" aria-hidden="true" />
      {!success && <span className={s.hintSweep} aria-hidden="true" data-testid="hold-hint-sweep" />}
      {success ? (
        <m.span
          layout
          className={s.success}
          initial={{ opacity: 0.7, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
        >
          <AnimatedIcon name="check-draw" size={14} play={1} />
          <span>{successLabel}</span>
        </m.span>
      ) : (
        <span className={s.label}>{armed ? `Click again to ${label.charAt(0).toLowerCase()}${label.slice(1)}` : label}</span>
      )}
    </Button>
  );
}
