import { memo, useMemo, type ReactNode } from 'react';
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

const components = (streaming: boolean): Components => ({
  pre: ({ node }) => {
    const code = (node as HastNode | undefined)?.children?.find(c => c.tagName === 'code');
    const cls = (code?.properties?.className as string[] | undefined)?.find(c => c.startsWith('language-')) ?? '';
    return <CodeBlock code={textOf(code).replace(/\n$/, '')} lang={cls.replace('language-', '')} streaming={streaming} />;
  },
  a: ({ href, children }) => (
    <a
      href={href}
      className={s.link}
      onClick={e => { e.preventDefault(); if (href && !openFileLink(href)) void openExternal(href); }}
      rel="noreferrer"
    >
      {children}
    </a>
  ),
  table: ({ children }) => <div className={s.tableWrap}><table>{children}</table></div>,
  img: ({ alt }) => <span className={s.imgAlt}>[image: {alt || 'untitled'}]</span>,
});

const PLUGINS = [remarkGfm];
const STATIC = components(false);
const LIVE = components(true);

const Block = memo(function Block({ source, live }: { source: string; live: boolean }) {
  return <ReactMarkdown remarkPlugins={PLUGINS} components={live ? LIVE : STATIC} skipHtml>{source}</ReactMarkdown>;
});

/**
 * Assistant Markdown (`react-markdown` + `remark-gfm`, lazy `vendor-markdown` chunk).
 * Completed blocks are memoized; while streaming only the tail block re-parses, so the
 * reply grows in place into its final markup (no swap at the end, CHAT-2).
 */
export default function Markdown({ content, streaming = false }: { content: string; streaming?: boolean }): ReactNode {
  const blocks = useMemo(() => splitBlocks(content), [content]);
  return (
    <div className={s.md} data-live={streaming ? '' : undefined}>
      {blocks.map((b, i) => {
        const tail = streaming && i === blocks.length - 1;
        return <Block key={i} source={tail ? stableTail(b) : b} live={tail} />;
      })}
    </div>
  );
}
