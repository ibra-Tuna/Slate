import { invoke } from '@tauri-apps/api/core';
import type { AttachmentMeta } from '../shared/bindings';
import type { PendingAttachment } from '../shared/uiTypes';
import type { AppStore } from '../store/createAppStore';
import { composerOf } from '../store/slices/composer';

/** Per-file size limit enforced in the UI before upload (the backend refuses above its own cap). */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
/** A paste longer than this becomes a text chip (PASTE-4K). */
export const PASTE_CHIP_CHARS = 4000;

export const formatBytes = (n: number): string =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

let seq = 0;
const localId = () => `att_${Date.now().toString(36)}_${(seq++).toString(36)}`;

/**
 * Backend seam. Task 1.x backend adds `add_attachment` / `remove_attachment`; they are invoked
 * by name until the generated bindings carry them (swap to `commands.*` then).
 */
export const attachmentApi = {
  add: async (fileName: string, mimeType: string, bytes: number[]) =>
    invoke<AttachmentMeta>('add_attachment', { fileName, mimeType, bytes }),
  remove: async (id: string) => { await invoke('remove_attachment', { id }); },
};

const readBytes = (file: File): Promise<ArrayBuffer> =>
  typeof file.arrayBuffer === 'function' ? file.arrayBuffer() : new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as ArrayBuffer); r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(file);
  });

export const isImage = (mime: string) => mime.startsWith('image/');

/** Registers files as chips (uploading -> ready/error). Oversize files become error chips with a message. */
export async function attachFiles(store: AppStore, tabId: string, files: File[]): Promise<void> {
  const S = () => store.getState();
  const items: { chip: PendingAttachment; file: File }[] = files.map(file => {
    const image = isImage(file.type);
    const tooBig = file.size > MAX_ATTACHMENT_BYTES;
    const chip: PendingAttachment = {
      localId: localId(), fileName: file.name || (image ? 'pasted-image.png' : 'file'), mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size, kind: image ? 'image' : 'file', status: tooBig ? 'error' : 'uploading',
      error: tooBig ? `Too large (${formatBytes(file.size)}). Limit is ${formatBytes(MAX_ATTACHMENT_BYTES)}.` : undefined,
      previewUrl: image && !tooBig && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : undefined,
    };
    return { chip, file };
  });
  S().addAttachments(tabId, items.map(i => i.chip));
  await Promise.all(items.filter(i => i.chip.status === 'uploading').map(async ({ chip, file }) => {
    try {
      const meta = await attachmentApi.add(chip.fileName, chip.mimeType, Array.from(new Uint8Array(await readBytes(file))));
      if (composerOf(S(), tabId).attachments.some(a => a.localId === chip.localId)) {
        S().updateAttachment(tabId, chip.localId, { status: 'ready', attachmentId: meta.id });
      } else void attachmentApi.remove(meta.id).catch(() => {});
    } catch (e) {
      const message = (e as { message?: string })?.message ?? 'Upload failed';
      S().updateAttachment(tabId, chip.localId, { status: 'error', error: message });
    }
  }));
}

/** A long paste becomes a text chip that can be restored into the field. */
export function attachPastedText(store: AppStore, tabId: string, text: string): void {
  store.getState().addAttachments(tabId, [{
    localId: localId(), fileName: `Pasted text (${text.length.toLocaleString('en-US')} chars)`, mimeType: 'text/plain',
    sizeBytes: new Blob([text]).size, kind: 'pastedText', status: 'ready', text,
  }]);
}

export function removeChip(store: AppStore, tabId: string, chip: PendingAttachment): void {
  if (chip.previewUrl && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(chip.previewUrl);
  store.getState().removeAttachment(tabId, chip.localId);
  if (chip.attachmentId) void attachmentApi.remove(chip.attachmentId).catch(() => {});
}

/** "Show in field": puts the pasted text back into the draft and drops the chip. */
export function restorePastedText(store: AppStore, tabId: string, chip: PendingAttachment): void {
  const S = store.getState();
  const draft = composerOf(S, tabId).draft;
  S.setDraft(tabId, draft ? `${draft}\n${chip.text ?? ''}` : chip.text ?? '');
  S.removeAttachment(tabId, chip.localId);
}
