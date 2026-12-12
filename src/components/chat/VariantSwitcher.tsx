import { Icon } from '../../design/icons/Icon';
import s from './Message.module.css';

export interface VariantSwitcherProps {
  /** Zero-based index of the visible version. */
  index: number;
  count: number;
  /** What is versioned: "Reply" or "Message". */
  noun: string;
  disabled?: boolean;
  onSelect: (index: number) => void;
}

/** Compact "‹ 2/3 ›" version control for an edited prompt or a regenerated reply. */
export function VariantSwitcher({ index, count, noun, disabled, onSelect }: VariantSwitcherProps) {
  if (count < 2) return null;
  return (
    <span className={s.vers} role="group" aria-label={`${noun} versions`} data-testid="variant-switcher">
      <button type="button" className={s.verBtn} aria-label="Previous version" disabled={disabled || index <= 0} onClick={() => onSelect(index - 1)}>
        <Icon name="chevron-left" size={12} />
      </button>
      <span className={s.verLabel} aria-live="polite">{index + 1}/{count}</span>
      <button type="button" className={s.verBtn} aria-label="Next version" disabled={disabled || index >= count - 1} onClick={() => onSelect(index + 1)}>
        <Icon name="chevron-right" size={12} />
      </button>
    </span>
  );
}
