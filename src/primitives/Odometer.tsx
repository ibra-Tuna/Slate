import { lazy, Suspense } from 'react';
import type { Format } from '@number-flow/react';
import { prefersReducedMotion } from '../lib/motionPref';
import s from './Odometer.module.css';

const NumberFlow = lazy(() => import('@number-flow/react'));

export interface OdometerProps {
  value: number;
  /** Intl.NumberFormat options (grouping, fraction digits, compact notation). */
  format?: Format;
  prefix?: string;
  suffix?: string;
  className?: string;
  label?: string;
}

/**
 * Lazy number odometer. `@number-flow/react` lives in its own chunk so the entry bundle stays
 * inside budget; reduced motion, tests and non-animating environments get the formatted value
 * without the custom element. The wrapper exposes the formatted real value on `aria-label`
 * (or the caller's label) and keeps tabular numerals so changing digits do not jitter.
 */
export function Odometer({ value, format, prefix, suffix, className, label }: OdometerProps) {
  const text = `${prefix ?? ''}${new Intl.NumberFormat(undefined, format as Intl.NumberFormatOptions).format(value)}${suffix ?? ''}`;
  const a11yLabel = label ?? text;
  const staticMode = import.meta.env.MODE === 'test' || prefersReducedMotion();
  const cls = [s.odometer, className].filter(Boolean).join(' ');
  if (staticMode) {
    return (
      <span className={cls} role="img" aria-label={a11yLabel} data-odometer="static">
        <span className={s.value} aria-hidden="true">{text}</span>
      </span>
    );
  }
  return (
    <span className={cls} role="img" aria-label={a11yLabel} data-odometer="flow">
      <Suspense fallback={<span className={s.value} aria-hidden="true">{text}</span>}>
        <NumberFlow className={s.flow} value={value} format={format} prefix={prefix} suffix={suffix} aria-hidden="true" />
      </Suspense>
    </span>
  );
}
