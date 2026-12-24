import s from './Odometer.module.css';

export interface OdometerProps {
  value: number;
  /** Intl.NumberFormat options (grouping, fraction digits, compact notation). */
  format?: Format;
  prefix?: string;
  suffix?: string;
  className?: string;
  label?: string;
}

/** Intl.NumberFormat subset accepted by this component. */
type Format = Intl.NumberFormatOptions;

/**
 * Formatted numeric readout. Always renders the real formatted value as plain text
 * (`@number-flow/react`'s shadow-DOM odometer did not style reliably under the Tauri CSP,
 * leaving every placeholder digit visible), keeps tabular numerals so changing digits do
 * not jitter, and exposes the value on `aria-label`.
 */
export function Odometer({ value, format, prefix, suffix, className, label }: OdometerProps) {
  const text = `${prefix ?? ''}${new Intl.NumberFormat(undefined, format).format(value)}${suffix ?? ''}`;
  const a11yLabel = label ?? text;
  const cls = [s.odometer, className].filter(Boolean).join(' ');
  return (
    <span className={cls} role="img" aria-label={a11yLabel} data-odometer="static">
      <span className={s.value} aria-hidden="true">{text}</span>
    </span>
  );
}
