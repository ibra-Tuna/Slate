import { classHighlighter, highlightCode } from '@lezer/highlight';
import type { Parser } from '@lezer/common';
import { parser as cssParser } from '@lezer/css';
import { parser as htmlParser } from '@lezer/html';
import { parser as jsParser } from '@lezer/javascript';
import { parser as jsonParser } from '@lezer/json';
import { parser as pyParser } from '@lezer/python';
import { parser as rustParser } from '@lezer/rust';
import type { ReactNode } from 'react';

const ts = jsParser.configure({ dialect: 'ts' });
const tsx = jsParser.configure({ dialect: 'ts jsx' });
const jsx = jsParser.configure({ dialect: 'jsx' });

const PARSERS: Record<string, Parser> = {
  js: jsParser, javascript: jsParser, mjs: jsParser, cjs: jsParser,
  jsx, ts, typescript: ts, tsx,
  css: cssParser, scss: cssParser,
  html: htmlParser, xml: htmlParser, svg: htmlParser, vue: htmlParser,
  json: jsonParser, jsonc: jsonParser,
  py: pyParser, python: pyParser,
  rs: rustParser, rust: rustParser,
};

export const languageLabel = (lang: string) => lang.trim().toLowerCase();

/**
 * Lezer highlighting (`highlightCode` + `classHighlighter`): emits `tok-*` spans that
 * Markdown.module.css colors from text tokens. Unknown languages render as plain text.
 * Code is never parsed twice for the same string (memoized by the caller).
 */
export function highlight(code: string, lang: string): ReactNode[] {
  const p = PARSERS[languageLabel(lang)];
  if (!p || code.length > 200_000) return [code];
  const out: ReactNode[] = [];
  let key = 0;
  try {
    highlightCode(code, p.parse(code), classHighlighter,
      (text, classes) => { out.push(classes ? <span key={key++} className={classes}>{text}</span> : text); },
      () => { out.push('\n'); });
  } catch {
    return [code];
  }
  return out;
}
