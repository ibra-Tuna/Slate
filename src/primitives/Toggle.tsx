import type { ButtonHTMLAttributes } from 'react';
import s from './Toggle.module.css';

export interface ToggleProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Needed unless an external <label htmlFor> or aria-labelledby names it. */
  label?: string;
}

/** Switch (role="switch"); Space/Enter toggle via the native button. */
export function Toggle({ checked, onChange, label, className, ...rest }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={[s.toggle, className].filter(Boolean).join(' ')}
      onClick={() => onChange(!checked)}
      {...rest}
    >
      <span className={s.knob} aria-hidden="true" />
    </button>
  );
}
