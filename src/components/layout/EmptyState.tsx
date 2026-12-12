import type { ReactNode } from 'react';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import type { PixelGlyphName } from '../../design/icons/names';
import s from './Shell.module.css';

/**
 * Empty state with a dot-matrix pixel glyph (§5.10). Loop glyphs breathe; `once` glyphs play
 * when the state appears. Under reduced motion every glyph shows its static rest pose.
 */
export function EmptyState({ glyph, title, hint, children }: { glyph: PixelGlyphName; title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className={s.empty}>
      <span className={s.emptyIcon} aria-hidden="true"><AnimatedIcon name={glyph} size={36} play={1} /></span>
      <span className={s.emptyTitle}>{title}</span>
      {hint && <span className={s.emptyHint}>{hint}</span>}
      {children}
    </div>
  );
}
