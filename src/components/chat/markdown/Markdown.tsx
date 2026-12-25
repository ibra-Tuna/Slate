import { memo, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { openExternal } from '../../../lib/openExternal';
import { openFileLink } from '../../../lib/openFile';
import { CodeBlock } from './CodeBlock';
import { splitBlocks, stableTail } from './splitBlocks';
import s from './Markdown.module.css';

type HastNode = { type: string; value?: string; tagName?: string; properties?: Record<string, unknown>; children?: HastNode[] };

function textOf(n: HastNode | undefined): string {
  if (!n) return '';
  if (n.type === 'text') return n.value ?? '';
  return (n.children ?? []).map(textOf).join('');
}

/** Show raw HTML tags (Vec<String>, <div>, <script>) as plain text instead of dropping them (CODE-51). */
function remarkHtmlAsText() {
  const walk = (node: HastNode) => {
    if (node.type === 'html') {
      node.type = 'text';
      return;
    }
    for (const child of node.children ?? []) walk(child);
  };
  return (tree: HastNode) => walk(tree);
}

/** Host of an http(s) address, or null for non-web links / invalid values. */
function hostOf(value: string): string | null {
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host.replace(/^www\./, '') || null;
  } catch {
    return null;
  }
}

function needsLinkConfirm(href: string, text: string, host: string): boolean {
  if (href.length > 200) return true;
  try {
    const url = new URL(href);
    if (url.search) return true;
  } catch { return true; }
  if (/^https?:\/\//i.test(text.trim())) {
    const shownHost = hostOf(text.trim());
    if (shownHost && shownHost !== host) return true;
  }
  return false;
}

function MarkdownLink({ href, children, node }: { href?: string; children?: ReactNode; node?: HastNode }) {
  const [asking, setAsking] = useState(false);
  if (!href) return <span>{children}</span>;
  const outside = /^https?:\/\//i.test(href) || /^mailto:/i.test(href);
  const host = hostOf(href);
  const shown = textOf(node as HastNode | undefined).trim();
  const showHost = !!host && !shown.toLowerCase().includes(host);
  const confirmFirst = outside && !!host && needsLinkConfirm(href, shown, host);
  const activate = () => {
    if (outside) {
      if (confirmFirst && !asking) { setAsking(true); return; }
      void openExternal(href);
    } else if (!openFileLink(href)) {
      // Non-http schemes are rejected by openExternal itself.
      if (/^[a-z][a-z0-9+.-]*:/i.test(href)) void openExternal(href);
    }
  };
  const onClick = (e: MouseEvent) => { e.preventDefault(); activate(); };
  const onAuxClick = (e: MouseEvent) => {
    if (e.button !== 1) return;
    e.preventDefault();
    activate(); // SEC-16: middle-click obeys the same check as a normal click.
  };
  return (
    <>
      <a
        href={href}
        title={href}
        className={s.link}
        onClick={onClick}
        onAuxClick={onAuxClick}
        rel="noreferrer"
      >
        {children}
      </a>
      {showHost && <span className={s.linkHost}> ({host})</span>}
      {asking && (
        <span className={s.linkAsk} role="alertdialog" aria-label="Open external link">
          <span>This link opens {host}: <code>{href}</code></span>
          <button type="button" className={s.linkAskBtn} onClick={() => { setAsking(false); void openExternal(href); }}>Open</button>
          <button type="button" className={s.linkAskBtn} onClick={() => setAsking(false)}>Cancel</button>
        </span>
      )}
    </>
  );
}

const components = (streaming: boolean): Components => ({
  pre: ({ node }) => {
    const code = (node as HastNode | undefined)?.children?.find(c => c.tagName === 'code');
    const cls = (code?.properties?.className as string[] | undefined)?.find(c => c.startsWith('language-')) ?? '';
    return <CodeBlock code={textOf(code).replace(/\n$/, '')} lang={cls.replace('language-', '')} streaming={streaming} />;
  },
  a: ({ href, children, node }) => <MarkdownLink href={href} node={node as HastNode | undefined}>{children}</MarkdownLink>,
  table: ({ children }) => <div className={s.tableWrap}><table>{children}</table></div>,
  img: ({ alt }) => <span className={s.imgAlt}>[image: {alt || 'untitled'}]</span>,
});

const PLUGINS = [remarkGfm, remarkHtmlAsText];
const STATIC = components(false);
const LIVE = components(true);

/** Reference-style link definitions (`[name]: https://…`) outside fenced code blocks (CODE-56). */
const REF_DEF = /^ {0,3}\[[^\]]+\]:\s+\S+/;
function collectReferenceDefinitions(source: string): string {
  const defs: string[] = [];
  let inFence = false;
  for (const line of source.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (!inFence && REF_DEF.test(line)) defs.push(line);
  }
  return defs.length ? defs.join('\n') : '';
}

/**
 * Reject pathological Markdown before the parser can exhaust memory or freeze the window
 * (SEC-4): more than 100 nested quotes/list levels, very wide tables, or oversized sources.
 */
export function isUnsafeMarkdown(source: string): boolean {
  if (source.length > 1_000_000) return true;
  for (const line of source.split('\n')) {
    let rest = line.trimStart();
    let quotes = 0;
    while (rest.startsWith('>')) {
      quotes += 1;
      if (quotes > 100) return true;
      rest = rest.slice(1).trimStart();
    }
    const leading = line.slice(0, line.length - line.trimStart().length);
    const indent = leading.replace(/\t/g, '    ').length;
    if (indent > 400) return true;
    let listDepth = 0;
    let probe = rest;
    const marker = /^(?:[-+*]|\d+\.)\s+/;
    while (marker.test(probe)) {
      listDepth += 1;
      if (listDepth > 100) return true;
      probe = probe.replace(marker, '');
    }
    if (/^\s*\|/.test(line) && line.split('|').length > 201) return true;
  }
  return false;
}

const Block = memo(function Block({ source, live }: { source: string; live: boolean }) {
  if (isUnsafeMarkdown(source)) {
    return <pre className={s.plainBlock} tabIndex={0}>{source}</pre>;
  }
  return <ReactMarkdown remarkPlugins={PLUGINS} components={live ? LIVE : STATIC}>{source}</ReactMarkdown>;
});

/**
 * SPEED-4: large streaming blocks (code fences or tables over ~200 lines) refresh at most
 * five times a second; finished blocks always render their exact source.
 */
function useThrottledText(value: string, enabled: boolean, intervalMs = 200): string {
  const [shown, setShown] = useState(value);
  const latest = useRef(value);
  const lastAt = useRef(0);
  const wasEnabled = useRef(false);
  latest.current = value;
  useEffect(() => {
    if (!enabled) {
      lastAt.current = 0;
      // Catch up once when the stream finishes; otherwise do not cause extra renders.
      if (wasEnabled.current) setShown(value);
      wasEnabled.current = false;
      return;
    }
    wasEnabled.current = true;
    const now = Date.now();
    const wait = Math.max(0, intervalMs - (now - lastAt.current));
    if (wait === 0) {
      lastAt.current = now;
      setShown(value);
      return;
    }
    const timer = setTimeout(() => {
      lastAt.current = Date.now();
      setShown(latest.current);
    }, wait);
    return () => clearTimeout(timer);
  }, [value, enabled, intervalMs]);
  return enabled ? shown : value;
}

/**
 * Assistant Markdown (`react-markdown` + `remark-gfm`, lazy `vendor-markdown` chunk).
 * Completed blocks are memoized; while streaming only the tail block re-parses, so the
 * reply grows in place into its final markup (no swap at the end, CHAT-2).
 */
export default function Markdown({ content, streaming = false }: { content: string; streaming?: boolean }): ReactNode {
  const blocks = useMemo(() => splitBlocks(content), [content]);
  const defs = useMemo(() => collectReferenceDefinitions(content), [content]);
  const tailRaw = blocks.length ? blocks[blocks.length - 1]! : '';
  const tailLarge = useMemo(() => {
    if (!streaming) return false;
    // Code fences and tables over ~200 lines are refreshed at most 5 times a second.
    let lines = 1;
    for (let i = 0; i < tailRaw.length; i++) if (tailRaw.charCodeAt(i) === 10) lines++;
    return lines > 200;
  }, [tailRaw, streaming]);
  const throttledTail = useThrottledText(tailRaw, tailLarge, 200);
  return (
    <div className={s.md} data-live={streaming ? '' : undefined}>
      {blocks.map((b, i) => {
        const tail = streaming && i === blocks.length - 1;
        let source = tail ? stableTail(tailLarge ? throttledTail : b) : b;
        // Give each split block the answer's reference definitions (CODE-56).
        if (defs && (source.includes('][') || /^\s*\[[^\]]+\]:/m.test(source))) source = `${source}\n\n${defs}`;
        return <Block key={i} source={source} live={tail} />;
      })}
    </div>
  );
}
