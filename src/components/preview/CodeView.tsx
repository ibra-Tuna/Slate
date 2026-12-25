import { classHighlighter, highlightCode } from '@lezer/highlight';
import { useMemo, type ReactNode } from 'react';
import { revealHiddenChars } from '../../lib/visibleText';
import { parserFor } from './previewParsers';
import s from './FilePreviewer.module.css';

const MAX_HIGHLIGHT = 200_000;

/** Read-only code with line numbers; Lezer `tok-*` classes are colored from text tokens. */
export default function CodeView({ path, content: raw, startLine }: { path: string; content: string; startLine: number }) {
  // SEC-14: make invisible/bidi characters visible in previews without touching the file.
  const content = raw.endsWith('\n') ? raw.slice(0, -1) : raw;
  const shown = useMemo(() => revealHiddenChars(content), [content]);
  const lines = useMemo(() => {
    const parser = parserFor(path);
    const rows: ReactNode[][] = [[]];
    const push = (n: ReactNode) => rows[rows.length - 1]!.push(n);
    let key = 0;
    if (parser && shown.length <= MAX_HIGHLIGHT) {
      try {
        highlightCode(shown, parser.parse(shown),
          classHighlighter,
          (text, cls) => push(cls ? <span key={key++} className={cls}>{text}</span> : text),
          () => rows.push([]));
        return rows;
      } catch { rows.length = 1; rows[0] = []; }
    }
    shown.split('\n').forEach((l, i) => { if (i) rows.push([]); push(l); });
    return rows;
  }, [path, shown]);
  return (
    <div className={s.code} role="region" aria-label="File contents" tabIndex={0}>
      <pre className={s.pre}>
        {lines.map((row, i) => (
          <div key={i} className={s.line}>
            <span className={s.ln} aria-hidden="true">{startLine + i}</span>
            <span className={s.src}>{row.length ? row : '\n'}</span>
          </div>
        ))}
      </pre>
    </div>
  );
}
