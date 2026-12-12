import type { ReactNode } from 'react';
import { Icon, type IconName } from '../../design/icons/Icon';
import s from './Shell.module.css';

export function EmptyState({ icon, title, hint, children }: { icon: IconName; title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className={s.empty}>
      <span className={s.emptyIcon} aria-hidden="true"><Icon name={icon} size={16} /></span>
      <span className={s.emptyTitle}>{title}</span>
      {hint && <span className={s.emptyHint}>{hint}</span>}
      {children}
    </div>
  );
}
