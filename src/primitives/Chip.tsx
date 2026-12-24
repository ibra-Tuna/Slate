import type { HTMLAttributes, ReactNode } from 'react';
import { Icon, type IconName } from '../design/icons/Icon';
import s from './Chip.module.css';

export interface ChipProps extends HTMLAttributes<HTMLSpanElement> {
  children: ReactNode;
  icon?: IconName;
  /** An authored animated icon (`AnimatedIcon`) for confirmation/status states. */
  iconNode?: ReactNode;
  /** Status chips need an icon as well as the word (§5.7). */
  tone?: 'neutral' | 'ok' | 'warn' | 'danger';
  shape?: 'tag' | 'pill';
}

export function Chip({ children, icon, iconNode, tone = 'neutral', shape = 'tag', className, ...rest }: ChipProps) {
  const cls = [s.chip, tone !== 'neutral' ? s[tone] : '', shape === 'pill' ? s.pill : '', className]
    .filter(Boolean).join(' ');
  return (
    <span className={cls} {...rest}>
      {iconNode ?? (icon && <Icon name={icon} size={12} className={s.ico} />)}
      <span className={s.label}>{children}</span>
    </span>
  );
}
