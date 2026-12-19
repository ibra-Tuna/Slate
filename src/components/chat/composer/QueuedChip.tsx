import { m } from 'motion/react';
import type { QueuedMessage } from '../../../shared/uiTypes';
import { Icon } from '../../../design/icons/Icon';
import s from './composer.module.css';

export interface QueuedChipProps { queued: QueuedMessage; onCancel: () => void; onSendNow: () => void }

/** The message waiting for the current reply to finish. Cancel removes it (with Undo toast). */
export function QueuedChip({ queued, onCancel, onSendNow }: QueuedChipProps) {
  const label = queued.text || `${queued.attachments.length} attachment${queued.attachments.length === 1 ? '' : 's'}`;
  return (
    <m.div
      layout
      className={s.queued}
      data-testid="queued-chip"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
    >
      <Icon name="clock" size={12} />
      <span className={s.queuedLabel}>Queued</span>
      <span className={s.queuedText}>{label}</span>
      <button type="button" className={s.chipLink} onClick={onSendNow}>Send now</button>
      <button type="button" className={s.chipX} aria-label="Cancel queued message" title="Cancel queued message" onClick={onCancel}><Icon name="x" size={12} /></button>
    </m.div>
  );
}
