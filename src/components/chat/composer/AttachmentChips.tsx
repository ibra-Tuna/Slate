import type { PendingAttachment } from '../../../shared/uiTypes';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { formatBytes } from '../../../chat/composerAttachments';
import { Icon } from '../../../design/icons/Icon';
import s from './composer.module.css';

export interface AttachmentChipsProps {
  items: PendingAttachment[];
  onRemove: (chip: PendingAttachment) => void;
  onShowInField: (chip: PendingAttachment) => void;
  onPreview: (chip: PendingAttachment) => void;
}

/** Row of attachment chips: click the chip body to preview, remove; error chips carry their message. */
export function AttachmentChips({ items, onRemove, onShowInField, onPreview }: AttachmentChipsProps) {
  const [chipsRef] = useAutoAnimate<HTMLUListElement>({ duration: 150, easing: 'ease-out' });
  if (items.length === 0) return null;
  return (
    <ul ref={chipsRef} className={s.chips} aria-label="Attachments">
      {items.map(a => (
        <li key={a.localId} className={s.chip} data-status={a.status} data-kind={a.kind}>
          <button
            type="button"
            className={s.chipPreview}
            aria-label={`Preview ${a.fileName}`}
            title={`Preview ${a.fileName}`}
            onClick={() => onPreview(a)}
          >
            {a.previewUrl
              ? <img className={s.thumb} src={a.previewUrl} alt="" />
              : <span className={s.chipIcon}><Icon name={a.kind === 'image' ? 'image' : a.kind === 'pastedText' ? 'clipboard' : 'file'} size={14} /></span>}
            <span className={s.chipText}>
              <span className={s.chipName}>{a.fileName}</span>
              <span className={s.chipMeta}>
                {a.status === 'error' ? <><Icon name="alert-circle" size={11} /> {a.error ?? 'Failed'}</>
                  : a.status === 'uploading' ? 'Uploading…' : formatBytes(a.sizeBytes)}
              </span>
            </span>
          </button>
          {a.kind === 'pastedText' && <button type="button" className={s.chipLink} onClick={() => onShowInField(a)}>Show in field</button>}
          <button type="button" className={s.chipX} aria-label={`Remove ${a.fileName}`} title={`Remove ${a.fileName}`} onClick={() => onRemove(a)}>
            <Icon name="x" size={12} />
          </button>
        </li>
      ))}
    </ul>
  );
}
