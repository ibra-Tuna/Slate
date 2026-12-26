import type { PendingAttachment } from '../../../shared/uiTypes';

export interface AttachmentPreviewData {
  fileName: string;
  mimeType: string;
  sizeBytes?: number;
  kind?: PendingAttachment['kind'];
  status?: PendingAttachment['status'];
  error?: string;
  previewUrl?: string;
  text?: string;
  textTruncated?: boolean;
  attachmentId?: string;
}

export const previewFromPending = (a: PendingAttachment): AttachmentPreviewData => ({
  fileName: a.fileName,
  mimeType: a.mimeType,
  sizeBytes: a.sizeBytes,
  kind: a.kind,
  status: a.status,
  error: a.error,
  previewUrl: a.previewUrl,
  text: a.text,
  textTruncated: a.textTruncated,
  attachmentId: a.attachmentId,
});

/**
 * Recovers the text of a sent file attachment from the fenced block the composer appends to
 * the user message (`[Attached file: name (mime)]` + a ```text fence).
 */
export function attachedFileText(messageBody: string, fileName: string): string | undefined {
  const marker = `[Attached file: ${fileName} (`;
  const start = messageBody.indexOf(marker);
  if (start < 0) return undefined;
  const lineEnd = messageBody.indexOf('\n', start);
  if (lineEnd < 0) return undefined;
  const rest = messageBody.slice(lineEnd + 1);
  const match = /^(`{3,})text\r?\n([\s\S]*?)\r?\n\1(?:\r?\n|$)/.exec(rest);
  return match ? match[2] : undefined;
}
