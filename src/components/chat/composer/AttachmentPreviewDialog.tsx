import { useEffect, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { copyText } from '../../../lib/clipboard';
import { formatBytes } from '../../../chat/composerAttachments';
import { Button } from '../../../primitives/Button';
import { Dialog } from '../../../primitives/Dialog';
import { SkeletonRows } from '../../../primitives/Skeleton';
import { commands } from '../../../shared/bindings';
import type { AttachmentPreviewData } from './attachmentPreviewData';
import { useAppStore, useAppStoreApi } from '../../../store/StoreProvider';
import s from './AttachmentPreview.module.css';

export interface AttachmentPreviewDialogProps {
  attachment: AttachmentPreviewData | null;
  onClose: () => void;
  onShowInField?: () => void;
}

/** Modal preview for a composer or sent attachment: image, UTF-8 text or pasted text. */
export default function AttachmentPreviewDialog({ attachment, onClose, onShowInField }: AttachmentPreviewDialogProps) {
  const store = useAppStoreApi();
  const openImage = useAppStore(st => st.openImage);
  const [src, setSrc] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    setSrc(null);
    setText(null);
    setLoading(false);
    setLoadError(null);
    if (!attachment) return;
    if (attachment.previewUrl) { setSrc(attachment.previewUrl); return; }
    if (attachment.text != null) { setText(attachment.text); return; }
    // Only stored images need the asset URL; text attachments carry their text in the message.
    if (!attachment.attachmentId || !attachment.mimeType.startsWith('image/')) return;
    let live = true;
    setLoading(true);
    commands.attachmentUrl(attachment.attachmentId).then(path => {
      if (!live) return;
      setSrc(/^(data:|blob:|https?:)/.test(path) ? path : convertFileSrc(path));
    }, () => { if (live) setLoadError('Could not load this attachment.'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [attachment]);

  if (!attachment) return null;
  const isImage = attachment.mimeType.startsWith('image/') || attachment.kind === 'image';
  const meta = [attachment.mimeType, attachment.sizeBytes != null ? formatBytes(attachment.sizeBytes) : '', attachment.textTruncated ? 'truncated' : ''].filter(Boolean).join(' · ');

  const copy = () => {
    if (!text) return;
    void copyText(text).then(
      () => store.getState().pushToast({ message: 'Copied attachment text.', tone: 'neutral' }),
      () => store.getState().pushToast({ message: 'Could not copy the attachment.', tone: 'danger' }),
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={attachment.fileName}
      description={meta}
      size="wide"
      footer={
        <>
          {text != null && text.length > 0 && <Button size="sm" variant="ghost" icon="copy" onClick={copy}>Copy text</Button>}
          {attachment.kind === 'pastedText' && onShowInField && (
            <Button size="sm" variant="secondary" onClick={() => { onShowInField(); onClose(); }}>Show in field</Button>
          )}
        </>
      }
    >
      <div className={s.preview} data-testid="attachment-preview" data-kind={isImage ? 'image' : 'text'}>
        {attachment.status === 'uploading' && !src && text == null && !loadError && (
          <p className={s.notice} role="status">This attachment is still uploading…</p>
        )}
        {attachment.status === 'error' && (
          <p className={s.error} role="alert">{attachment.error ?? 'This attachment could not be read.'}</p>
        )}
        {isImage && src && (
          <>
            <div className={s.imageWrap}>
              <img className={s.image} src={src} alt={attachment.fileName} />
            </div>
            <div className={s.imageActions}>
              <Button size="sm" variant="ghost" icon="expand" onClick={() => openImage({ src, alt: attachment.fileName })}>Open full screen</Button>
            </div>
          </>
        )}
        {!isImage && text != null && (
          <>
            {attachment.textTruncated && <p className={s.notice} role="status">Showing the first {text.length.toLocaleString('en-US')} characters.</p>}
            <pre className={s.text} tabIndex={0} aria-label={`${attachment.fileName} contents`}>{text || '(empty file)'}</pre>
          </>
        )}
        {loading && <SkeletonRows label="Loading attachment preview" count={5} rowHeight={20} gap={6} />}
        {loadError && <p className={s.error} role="alert">{loadError}</p>}
        {!loading && !loadError && !isImage && text == null && attachment.status !== 'error' && attachment.status !== 'uploading' && (
          <p className={s.notice}>No preview is available for this file. It is still included with your message.</p>
        )}
      </div>
    </Dialog>
  );
}
