import { memo, useMemo, useState } from 'react';
import { CopyButton } from '../CopyButton';
import { highlight, languageLabel } from './highlight';
import s from './Markdown.module.css';

const COLLAPSE_AT = 30;

/**
 * Fenced code (§5.6 CodeBlock): sticky header with the language label and Copy (never typed
 * out while streaming: the header renders as soon as the fence opens), Lezer highlighting,
 * collapse after 30 lines with "Show all". The Preview tab for html/svg/md arrives with the
 * preview server (Task 4.3).
 */
export const CodeBlock = memo(function CodeBlock({ code, lang, streaming }: { code: string; lang: string; streaming?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const label = languageLabel(lang) || 'text';
  const lines = useMemo(() => code.split('\n').length, [code]);
  const collapsible = !streaming && lines > COLLAPSE_AT;
  const shown = collapsible && !expanded ? code.split('\n').slice(0, COLLAPSE_AT).join('\n') : code;
  // SPEED-4: while a fence is still arriving render it as plain text; colour it once when it ends.
  const tokens = useMemo(() => (streaming ? code : highlight(shown, label)), [streaming, shown, label, code]);
  return (
    <div className={s.code} data-collapsed={collapsible && !expanded ? '' : undefined}>
      <div className={s.codeHead}>
        <span className={s.codeLang}>{label}</span>
        <span className={s.codeLines} aria-hidden="true">{lines} {lines === 1 ? 'line' : 'lines'}</span>
        <CopyButton text={() => code} label="Copy" compact className={s.codeCopy} />
      </div>
      <pre className={s.codeBody} tabIndex={0} aria-label={`${label} code`}><code>{tokens}</code></pre>
      {collapsible && (
        <button type="button" className={s.codeMore} aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
          {expanded ? 'Show less' : `Show all ${lines} lines`}
        </button>
      )}
    </div>
  );
});
