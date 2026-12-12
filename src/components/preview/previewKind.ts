import type { Parser } from '@lezer/common';
import { parser as cssParser } from '@lezer/css';
import { parser as htmlParser } from '@lezer/html';
import { parser as jsParser } from '@lezer/javascript';
import { parser as jsonParser } from '@lezer/json';
import { parser as pyParser } from '@lezer/python';
import { parser as rustParser } from '@lezer/rust';

export type PreviewKind = 'markdown' | 'image' | 'media' | 'pdf' | 'text';

const ext = (path: string) => path.split('/').pop()!.split('.').slice(1).pop()?.toLowerCase() ?? '';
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

const ts = jsParser.configure({ dialect: 'ts' });
const tsx = jsParser.configure({ dialect: 'ts jsx' });
const jsx = jsParser.configure({ dialect: 'jsx' });
const PARSERS: Record<string, Parser> = {
  js: jsParser, mjs: jsParser, cjs: jsParser, jsx, ts, mts: ts, tsx,
  css: cssParser, html: htmlParser, htm: htmlParser, xml: htmlParser, svg: htmlParser, vue: htmlParser,
  json: jsonParser, jsonc: jsonParser, py: pyParser, rs: rustParser,
};

/** Lezer parser chosen by file extension; undefined renders plain text. */
export const parserFor = (path: string): Parser | undefined => PARSERS[ext(path)];

/** Attachment id when `path` lives in the attachments dir (the only asset-protocol scope). */
export function attachmentId(path: string): string | null {
  const m = /^attachments\/([^/]+)$/.exec(path);
  return m ? m[1]! : null;
}
