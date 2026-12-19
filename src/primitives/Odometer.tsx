import { lazy, Suspense } from 'react';
import type { Format } from '@number-flow/react';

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
 * inside budget; reduced motion and jsdom get the formatted value without the custom element.
 */
export function Odometer({ value, format, prefix, suffix, className, label }: OdometerProps) {
  const text = `${prefix ?? ''}${new Intl.NumberFormat(undefined, format as Intl.NumberFormatOptions).format(value)}${suffix ?? ''}`;
  if (import.meta.env.MODE === 'test' || (typeof document !== 'undefined' && document.documentElement.dataset.motion === 'reduce')) {
    return <span className={className} aria-label={label}>{text}</span>;
  }
  return (
    <span className={className} aria-label={label}>
      <Suspense fallback={text}>
        <NumberFlow value={value} format={format} prefix={prefix} suffix={suffix} />
      </Suspense>
    </span>
  );
}
