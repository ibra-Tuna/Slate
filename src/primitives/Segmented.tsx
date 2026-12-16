import { useRef, type KeyboardEvent } from 'react';
import { useSlidingIndicator } from '../hooks/useSlidingIndicator';
import s from './Segmented.module.css';

export interface SegmentedOption<T extends string | number> { value: T; label: string }
export interface SegmentedProps<T extends string | number> {
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (v: T) => void;
  label: string;
  className?: string;
  disabled?: boolean;
}

/** Radio group with roving tabindex: ←/→/↑/↓ move and select, Home/End jump. */
export function Segmented<T extends string | number>({ value, options, onChange, label, className, disabled = false }: SegmentedProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const idx = Math.max(0, options.findIndex(o => o.value === value));
  const { containerRef, box } = useSlidingIndicator<HTMLDivElement>(idx);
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
    <div ref={containerRef} role="radiogroup" aria-label={label} className={[s.seg, className].filter(Boolean).join(' ')} data-disabled={disabled ? '' : undefined} onKeyDown={onKeyDown}>
      {box && <span className={s.indicator} aria-hidden="true" style={{ transform: `translateX(${box.x}px)`, width: box.w }} />}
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
          data-sliding-item=""
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
