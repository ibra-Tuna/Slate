import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Icon, type IconName } from '../design/icons/Icon';
import { ariaKeys } from '../lib/shortcuts';
import { Tooltip } from './Tooltip';
import s from './IconButton.module.css';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** Accessible name; the tooltip repeats it (§5.9 #9). */
  label: string;
  icon: IconName;
  /** Replaces the sprite icon, e.g. a state-driven `<AnimatedIcon>`. `icon` stays the fallback name. */
  iconNode?: ReactNode;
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
  { label, icon, iconNode, iconSize = 16, shortcut, size = 'md', variant = 'ghost', pressed, badge, tooltip = true, tooltipSide, className, type = 'button', ...rest },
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
      {iconNode ?? <Icon name={icon} size={iconSize} animate />}
      {badge != null && badge !== 0 && <span className={s.badge} aria-hidden="true">{badge}</span>}
    </button>
  );
  return tooltip ? <Tooltip label={label} shortcut={shortcut} side={tooltipSide}>{btn}</Tooltip> : btn;
});
