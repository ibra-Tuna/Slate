import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { revealHiddenChars } from '../../lib/visibleText';
import type { IconName } from '../../design/icons/names';
import { Button } from '../../primitives/Button';
import { SkeletonRows } from '../../primitives/Skeleton';
import { EmptyState } from '../layout/EmptyState';
import s from './FileTree.module.css';
import { parentOf, useFileTree } from './useFileTree';

const CODE = /\.(tsx?|jsx?|css|json|html|rs|toml|ya?ml|md|sh|py|go|c|h|cpp)$/i;
const fileIcon = (name: string): IconName => (CODE.test(name) ? 'file-code' : 'file');

/** `.row` height (22px) + the 4px gap; the absolute offsets below are measured in this 26px stride. */
const ROW_H = 26;
/** Breathing room above the first row (`--space-2`), included in the scroll offsets. */
const PAD = 8;
/** Rows drawn outside the viewport, so a fast wheel or PageDown does not flash empty space. */
const OVERSCAN = 8;
/** jsdom reports clientHeight 0; the fallback keeps unit tests rendering a window. */
const FALLBACK_H = 600;

interface Props {
  tabId: string;
  /** Called when a file row is activated (Enter, Space or click). */
  onOpenFile?: (path: string) => void;
}

/**
 * Lazy, windowed file tree (§5.6 Files pane). WAI-ARIA tree: one tab stop (roving tabindex),
 * Up/Down move, Right expands or enters a folder, Left collapses or goes to the parent,
 * Home/End jump, Enter/Space toggle a folder or open a file.
 *
 * Only the rows around the viewport are mounted (a wide folder used to mount thousands of
 * rows and SVG uses), and `aria-posinset`/`aria-setsize` keep each rendered row's logical
 * position, so the tree still reads as a whole. The focused row is pinned so it never
 * unmounts while the pointer scrolls elsewhere.
 */
export function FileTree({ tabId, onOpenFile }: Props) {
  const { rows, toggle, error, rootLoading, empty, reload } = useFileTree(tabId);
  const [active, setActive] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(FALLBACK_H);
  const scroller = useRef<HTMLDivElement>(null);
  const refs = useRef(new Map<string, HTMLDivElement>());
  const focusNext = useRef<string | null>(null);

  const activePath = rows.some(r => r.node.path === active) ? active : (rows[0]?.node.path ?? null);
  const activeIndex = rows.findIndex(r => r.node.path === activePath);

  useEffect(() => {
    if (focusNext.current) {
      refs.current.get(focusNext.current)?.focus();
      focusNext.current = null;
    }
  });

  // Scroll state is the windowing input; the height fallback keeps a zero-height pane usable.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const sync = () => { setScrollTop(el.scrollTop); setHeight(el.clientHeight || FALLBACK_H); };
    sync();
    el.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    return () => { el.removeEventListener('scroll', sync); window.removeEventListener('resize', sync); };
  }, [error, rootLoading, empty]);

  /** Brings row `i` into view before it is focused; a far jump (Home/End) relies on this. */
  const ensureVisible = (i: number) => {
    const el = scroller.current;
    if (!el || i < 0) return;
    const top = PAD + i * ROW_H;
    const bottom = top + ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + (el.clientHeight || FALLBACK_H)) el.scrollTop = bottom - (el.clientHeight || FALLBACK_H);
    setScrollTop(el.scrollTop);
  };

  const move = (path: string | undefined) => {
    if (!path) return;
    ensureVisible(rows.findIndex(r => r.node.path === path));
    setActive(path);
    focusNext.current = path;
  };

  const activate = (path: string) => {
    const r = rows.find(r => r.node.path === path);
    if (!r) return;
    if (r.error) { if (r.retryPath !== undefined) reload(r.retryPath); return; }
    if (r.more) return;
    setActive(path);
    if (r.node.isDir) toggle(path);
    else { setSelected(path); onOpenFile?.(path); }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = rows.findIndex(r => r.node.path === activePath);
    const r = rows[i];
    if (!r) return;
    switch (e.key) {
      case 'ArrowDown': move(rows[Math.min(i + 1, rows.length - 1)]?.node.path); break;
      case 'ArrowUp': move(rows[Math.max(i - 1, 0)]?.node.path); break;
      case 'Home': move(rows[0]?.node.path); break;
      case 'End': move(rows[rows.length - 1]?.node.path); break;
      case 'ArrowRight':
        if (!r.node.isDir) return;
        if (!r.expanded) toggle(r.node.path, true);
        else if (rows[i + 1]?.level === r.level + 1) move(rows[i + 1]!.node.path);
        break;
      case 'ArrowLeft':
        if (r.node.isDir && r.expanded) toggle(r.node.path, false);
        else if (r.level > 1) move(parentOf(r.node.path));
        break;
      case 'Enter':
      case ' ': activate(r.node.path); break;
      default: return;
    }
    e.preventDefault();
  };

  if (error) {
    return (
      <div className={s.error} role="alert">
        <Icon name="alert-circle" size={14} />
        <span className={s.errorText}>{error}</span>
        <Button size="sm" variant="ghost" icon="refresh" onClick={() => void reload()}>Retry</Button>
      </div>
    );
  }
  if (rootLoading) return <SkeletonRows className={s.skeleton} label="Reading folder" count={8} rowHeight={22} gap={4} />;
  if (empty) return <EmptyState glyph="files-empty" title="This folder is empty" hint="Files you add show up here." />;

  const total = rows.length;
  const first = Math.max(0, Math.floor((scrollTop - PAD) / ROW_H) - OVERSCAN);
  const last = Math.min(total, Math.ceil((scrollTop + height - PAD) / ROW_H) + OVERSCAN);
  const windowed: number[] = [];
  for (let i = first; i < last; i++) windowed.push(i);
  // The focused row stays mounted even when the pointer scrolls it out of the window.
  if (activeIndex >= 0 && (activeIndex < first || activeIndex >= last)) windowed.push(activeIndex);
  windowed.sort((a, b) => a - b);

  return (
    <div ref={scroller} role="tree" aria-label="Files" className={s.tree} data-pane="files" onKeyDown={onKeyDown} data-testid="file-tree">
      <div className={s.sizer} style={{ height: PAD + total * ROW_H }}>
        {windowed.map(i => {
          const { node, level, expanded, loading, pos, size, error, more, retryPath } = rows[i]!;
          if (error) {
            return (
              <div
                key={node.path}
                ref={el => { if (el) refs.current.set(node.path, el); else refs.current.delete(node.path); }}
                role="treeitem"
                aria-level={level}
                aria-posinset={pos}
                aria-setsize={size}
                aria-selected={false}
                tabIndex={node.path === activePath ? 0 : -1}
                className={`${s.row} ${s.errorRow}`}
                style={{ '--level': level, top: PAD + i * ROW_H } as React.CSSProperties}
                data-path={node.path}
                data-row-kind="error"
                onFocus={() => setActive(node.path)}
              >
                <span className={s.chevron} aria-hidden="true" />
                <Icon name="alert-circle" size={13} className={s.icon} />
                <span className={s.name} role="alert">Could not read this folder{error ? `: ${error}` : ''}</span>
                <Button
                  size="sm" variant="ghost" icon="refresh"
                  onClick={e => { e.stopPropagation(); if (retryPath !== undefined) reload(retryPath); }}
                >
                  Retry
                </Button>
              </div>
            );
          }
          if (more) {
            return (
              <div
                key={node.path}
                ref={el => { if (el) refs.current.set(node.path, el); else refs.current.delete(node.path); }}
                role="treeitem"
                aria-level={level}
                aria-posinset={pos}
                aria-setsize={size}
                aria-selected={false}
                aria-disabled="true"
                tabIndex={-1}
                className={`${s.row} ${s.moreRow}`}
                style={{ '--level': level, top: PAD + i * ROW_H } as React.CSSProperties}
                data-path={node.path}
                data-row-kind="more"
              >
                <span className={s.chevron} aria-hidden="true" />
                <Icon name="alert-circle" size={13} className={s.icon} />
                <span className={s.name}>More files not shown</span>
              </div>
            );
          }
          return (
            <div
              key={node.path}
              ref={el => { if (el) refs.current.set(node.path, el); else refs.current.delete(node.path); }}
              role="treeitem"
              aria-level={level}
              aria-posinset={pos}
              aria-setsize={size}
              aria-expanded={node.isDir ? expanded : undefined}
              aria-selected={selected === node.path}
              aria-busy={loading || undefined}
              tabIndex={node.path === activePath ? 0 : -1}
              className={s.row}
              style={{ '--level': level, top: PAD + i * ROW_H } as React.CSSProperties}
              data-path={node.path}
              data-file={!node.isDir ? '' : undefined}
              data-dir={node.isDir ? '' : undefined}
              onFocus={() => setActive(node.path)}
              onClick={() => activate(node.path)}
            >
              <span className={s.chevron} aria-hidden="true">
                {node.isDir && <AnimatedIcon name="chevron-toggle" size={12} state={expanded ? 'expanded' : 'collapsed'} />}
              </span>
              <Icon name={node.isDir ? (expanded ? 'folder-open' : 'folder') : fileIcon(node.name)} size={13} className={s.icon} />
              <span className={s.name}>{revealHiddenChars(node.name)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
