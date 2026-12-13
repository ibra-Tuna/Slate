import type { PixelGlyphName } from '../../design/icons/names';
import { Chip } from '../../primitives/Chip';
import { EmptyState } from './EmptyState';

/**
 * Honest state for a surface the backend cannot serve yet (UI-CONTRACT §2): a visible
 * "Not available yet" chip plus the reason, never a hidden control or a fake empty state.
 */
export function GatedPane({ glyph, title, reason }: { glyph: PixelGlyphName; title: string; reason: string }) {
  return (
    <div data-testid="gated-pane" data-gated="">
      <EmptyState glyph={glyph} title={title} hint={reason}>
        <Chip font="sans" icon="lock" tone="warn">Not available yet</Chip>
      </EmptyState>
    </div>
  );
}
