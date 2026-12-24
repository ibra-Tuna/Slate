export type PreviewKind = 'markdown' | 'image' | 'media' | 'pdf' | 'text';

export const ext = (path: string) => path.split('/').pop()!.split('.').slice(1).pop()?.toLowerCase() ?? '';
export const baseName = (path: string) => path.split('/').pop() ?? path;

const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg']);
const MEDIA = new Set(['mp3', 'wav', 'ogg', 'flac', 'mp4', 'webm', 'mkv', 'mov']);

export function previewKind(path: string): PreviewKind {
  const e = ext(path);
  if (e === 'md' || e === 'markdown') return 'markdown';
  if (IMAGE.has(e)) return 'image';
  if (MEDIA.has(e)) return 'media';
  if (e === 'pdf') return 'pdf';
  return 'text';
}

/** Attachment id when `path` lives in the attachments dir (the only asset-protocol scope). */
export function attachmentId(path: string): string | null {
  const m = /^attachments\/([^/]+)$/.exec(path);
  if (!m) return null;
  // Stored attachment files are `<id>.<ext>`; Rust ids are extensionless stems.
  return m[1]!.replace(/\.[^.]+$/, '');
}
