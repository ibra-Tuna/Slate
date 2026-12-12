import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Icon, type IconName } from '../design/icons/Icon';
import { ariaKeys } from '../lib/shortcuts';
import { Tooltip } from './Tooltip';
import s from './IconButton.module.css';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Accessible name; the tooltip repeats it (§5.9 #9). */
  label: string;
  icon: IconName;
  iconSize?: number;
  /** Canonical combo shown in the tooltip, e.g. "Mod+I". */
  shortcut?: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'ghost' | 'outline';
  pressed?: boolean;
  badge?: number | string | null;
  tooltip?: boolean;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, iconSize = 16, shortcut, size = 'md', variant = 'ghost', pressed, badge, tooltip = true, tooltipSide, className, type = 'button', ...rest },
  ref,
) {
  const cls = [s.btn, size !== 'md' ? s[size] : '', variant === 'outline' ? s.outline : '', className].filter(Boolean).join(' ');
  const btn = (
    <button
      ref={ref}
      type={type}
      className={cls}
      aria-label={label}
      aria-pressed={pressed}
      aria-keyshortcuts={shortcut ? ariaKeys(shortcut) : undefined}
      {...rest}
    >
      <Icon name={icon} size={iconSize} />
      {badge != null && badge !== 0 && <span className={s.badge} aria-hidden="true">{badge}</span>}
    </button>
  );
  return tooltip ? <Tooltip label={label} shortcut={shortcut} side={tooltipSide}>{btn}</Tooltip> : btn;
});
