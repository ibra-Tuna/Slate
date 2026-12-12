import type { Parser } from '@lezer/common';
import { parser as cssParser } from '@lezer/css';
import { parser as htmlParser } from '@lezer/html';
import { parser as jsParser } from '@lezer/javascript';
import { parser as jsonParser } from '@lezer/json';
import { parser as pyParser } from '@lezer/python';
import { parser as rustParser } from '@lezer/rust';
import { ext } from './previewKind';

const ts = jsParser.configure({ dialect: 'ts' });
const tsx = jsParser.configure({ dialect: 'ts jsx' });
const jsx = jsParser.configure({ dialect: 'jsx' });
const PARSERS: Record<string, Parser> = {
  js: jsParser, mjs: jsParser, cjs: jsParser, jsx, ts, mts: ts, tsx,
  css: cssParser, html: htmlParser, htm: htmlParser, xml: htmlParser, svg: htmlParser, vue: htmlParser,
  json: jsonParser, jsonc: jsonParser, py: pyParser, rs: rustParser,
};

/** Lezer parser chosen by file extension; undefined renders plain text. Lives apart from previewKind so the entry chunk never pulls the parsers. */
export const parserFor = (path: string): Parser | undefined => PARSERS[ext(path)];
