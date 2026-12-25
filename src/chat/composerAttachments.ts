import { invoke } from '@tauri-apps/api/core';
import { commands, type AttachmentMeta } from '../shared/bindings';
import type { PendingAttachment } from '../shared/uiTypes';
import type { AppStore } from '../store/createAppStore';
import { composerOf } from '../store/slices/composer';

/** Per-file size limit enforced in the UI before upload (the backend refuses above its own cap). */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
/** Text files are capped so one attachment cannot exhaust a model's context (FEAT-1). */
export const MAX_ATTACHMENT_TEXT_CHARS = 120_000;
/** A paste longer than this becomes a text chip (PASTE-4K). */
export const PASTE_CHIP_CHARS = 4000;

export const formatBytes = (n: number): string =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

let seq = 0;
const localId = () => `att_${Date.now().toString(36)}_${(seq++).toString(36)}`;

/** Backend seam: raw-body `attachment_put` (bytes + headers) and `remove_attachment`. */
export const attachmentApi = {
  add: async (fileName: string, mimeType: string, bytes: Uint8Array) =>
    invoke<AttachmentMeta>('attachment_put', bytes, { headers: { fileName: encodeURIComponent(fileName), mimeType } }),
  remove: async (id: string) => { await commands.removeAttachment(id); },
};

const readBytes = (file: File): Promise<ArrayBuffer> =>
  typeof file.arrayBuffer === 'function' ? file.arrayBuffer() : new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as ArrayBuffer); r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(file);
  });

export const isImage = (mime: string) => mime.startsWith('image/');
const isPdf = (mime: string, name: string) => mime === 'application/pdf' || /\.pdf$/i.test(name);

/** Strict UTF-8 text decode; binary or non-UTF-8 files return null and become error chips. */
export function decodeAttachmentText(bytes: Uint8Array): { text: string; truncated: boolean } | null {
  if (bytes.includes(0)) return null;
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (decoded.length <= MAX_ATTACHMENT_TEXT_CHARS) return { text: decoded, truncated: false };
    return { text: decoded.slice(0, MAX_ATTACHMENT_TEXT_CHARS), truncated: true };
  } catch {
    return null;
  }
}

/** Registers files as chips (uploading -> ready/error). Oversize files become error chips with a message. */
export async function attachFiles(store: AppStore, tabId: string, files: File[]): Promise<void> {
  const S = () => store.getState();
  const items: { chip: PendingAttachment; file: File }[] = files.map(file => {
    const image = isImage(file.type);
    const pdf = !image && isPdf(file.type, file.name);
    const tooBig = file.size > MAX_ATTACHMENT_BYTES;
    const empty = file.size === 0;
    const error = tooBig
      ? `Too large (${formatBytes(file.size)}). Limit is ${formatBytes(MAX_ATTACHMENT_BYTES)}.`
      : empty ? 'This file is empty.' : pdf ? 'PDF text cannot be read yet. Attach a text file or paste the text.' : undefined;
    const chip: PendingAttachment = {
      localId: localId(), fileName: file.name || (image ? 'pasted-image.png' : 'file'), mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size, kind: image ? 'image' : 'file', status: error ? 'error' : 'uploading', error,
      previewUrl: image && !tooBig && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : undefined,
    };
    return { chip, file };
  });
  S().addAttachments(tabId, items.map(i => i.chip));
  await Promise.all(items.filter(i => i.chip.status === 'uploading').map(async ({ chip, file }) => {
    try {
      const bytes = new Uint8Array(await readBytes(file));
      let text: string | undefined;
      let textTruncated = false;
      if (chip.kind === 'file') {
        const decoded = decodeAttachmentText(bytes);
        if (!decoded) {
          S().updateAttachment(tabId, chip.localId, { status: 'error', error: 'Only UTF-8 text files can be read. Convert this file to text first.' });
          return;
        }
        text = decoded.text;
        textTruncated = decoded.truncated;
      }
      const meta = await attachmentApi.add(chip.fileName, chip.mimeType, bytes);
      if (composerOf(S(), tabId).attachments.some(a => a.localId === chip.localId)) {
        S().updateAttachment(tabId, chip.localId, { status: 'ready', attachmentId: meta.id, text, ...(textTruncated ? { textTruncated: true } : {}) });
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
