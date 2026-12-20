import { useId, useRef, type KeyboardEvent } from 'react';
import { m } from 'motion/react';
import { Icon, type IconName } from '../design/icons/Icon';
import s from './Segmented.module.css';

export interface SegmentedOption<T extends string | number> { value: T; label: string; icon?: IconName; iconEnd?: IconName }
export interface SegmentedProps<T extends string | number> {
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (v: T) => void;
  label: string;
  className?: string;
  disabled?: boolean;
}

/** Radio group with roving tabindex: arrows move and select, Home/End jump. */
export function Segmented<T extends string | number>({ value, options, onChange, label, className, disabled = false }: SegmentedProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const layoutId = useId();
  const idx = Math.max(0, options.findIndex(o => o.value === value));
  const move = (to: number) => {
    const n = (to + options.length) % options.length;
    onChange(options[n]!.value);
    refs.current[n]?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (disabled) return;
    const map: Record<string, number> = { ArrowRight: idx + 1, ArrowDown: idx + 1, ArrowLeft: idx - 1, ArrowUp: idx - 1, Home: 0, End: options.length - 1 };
    const to = map[e.key];
    if (to === undefined) return;
    e.preventDefault();
    move(to);
  };
  return (
    <div role="radiogroup" aria-label={label} className={[s.seg, className].filter(Boolean).join(' ')} data-disabled={disabled ? '' : undefined} onKeyDown={onKeyDown}>
      {options.map((o, i) => (
        <button
          key={String(o.value)}
          ref={el => { refs.current[i] = el; }}
          type="button"
          role="radio"
          aria-checked={i === idx}
          tabIndex={i === idx ? 0 : -1}
          className={s.opt}
          disabled={disabled}
          onClick={() => onChange(o.value)}
        >
          {i === idx && <m.span layoutId={`segmented-${layoutId}`} className={s.indicator} aria-hidden="true" />}
          <span className={s.optContent}>
            {o.icon && <Icon name={o.icon} size={14} className={s.optIcon} />}
            {o.label && <span className={s.optLabel}>{o.label}</span>}
            {o.iconEnd && <Icon name={o.iconEnd} size={14} className={s.optIcon} />}
          </span>
        </button>
      ))}
    </div>
  );
}
