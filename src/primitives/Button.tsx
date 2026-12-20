import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { m, type HTMLMotionProps } from 'motion/react';
import { Icon, type IconName } from '../design/icons/Icon';
import s from './Button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  icon?: IconName;
  iconEnd?: IconName;
  children?: ReactNode;
  /** Shared-element morph target (Motion `layoutId`). */
  layoutId?: string;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, iconEnd, className, children, type = 'button', ...rest },
  ref,
) {
  const cls = [s.btn, s[variant], size === 'sm' ? s.sm : '', className].filter(Boolean).join(' ');
  return (
    <m.button
      ref={ref}
      type={type}
      className={cls}
      whileTap={rest.disabled || (variant !== 'primary' && variant !== 'danger') ? undefined : { scale: 0.98 }}
      {...(rest as HTMLMotionProps<'button'>)}
    >
      {icon && <Icon name={icon} size={14} className={s.icon} animate />}
      {children}
      {iconEnd && <Icon name={iconEnd} size={12} className={s.icon} animate />}
    </m.button>
  );
});
