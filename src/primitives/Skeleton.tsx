import type { CSSProperties } from 'react';
import s from './Skeleton.module.css';

export interface SkeletonRowsProps {
  /** Number of rows matching the final list's visible count. */
  count?: number;
  /** Row height in px; match the real row so content lands without a layout shift. */
  rowHeight?: number;
  gap?: number;
  label?: string;
  className?: string;
}

/** Static loading placeholder (no shimmer loop). Real content fades in with opacity only. */
export function SkeletonRows({ count = 4, rowHeight, gap, label, className }: SkeletonRowsProps) {
  const style = {
    ...(rowHeight != null ? { '--sk-row-h': `${rowHeight}px` } : {}),
    ...(gap != null ? { '--sk-gap': `${gap}px` } : {}),
  } as CSSProperties;
  return (
    <div
      className={[s.rows, className].filter(Boolean).join(' ')}
      role={label ? 'status' : undefined}
      aria-busy={label ? 'true' : undefined}
      aria-label={label}
      style={style}
    >
      {label && <span className="sr-only" aria-busy="true">{label}</span>}
      {Array.from({ length: count }, (_, i) => <span key={i} className={s.row} data-skeleton-row aria-hidden="true" />)}
    </div>
  );
}
