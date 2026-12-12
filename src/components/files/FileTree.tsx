import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from '../../design/icons/Icon';
import type { IconName } from '../../design/icons/names';
import { EmptyState } from '../layout/EmptyState';
import s from './FileTree.module.css';
import { parentOf, useFileTree } from './useFileTree';

const CODE = /\.(tsx?|jsx?|css|json|html|rs|toml|ya?ml|md|sh|py|go|c|h|cpp)$/i;
const fileIcon = (name: string): IconName => (CODE.test(name) ? 'file-code' : 'file');

interface Props {
  tabId: string;
  /** Called when a file row is activated (Enter, Space or click). */
  onOpenFile?: (path: string) => void;
}

/**
 * Lazy file tree (§5.6 Files pane). WAI-ARIA tree: one tab stop (roving tabindex), Up/Down move,
 * Right expands or enters a folder, Left collapses or goes to the parent, Home/End jump,
 * Enter/Space toggle a folder or open a file.
 */
export function FileTree({ tabId, onOpenFile }: Props) {
  const { rows, toggle, error, rootLoading, empty, reload } = useFileTree(tabId);
  const [active, setActive] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLDivElement>());
  const focusNext = useRef<string | null>(null);

  const activePath = rows.some(r => r.node.path === active) ? active : (rows[0]?.node.path ?? null);

  useEffect(() => {
    if (focusNext.current) {
      refs.current.get(focusNext.current)?.focus();
      focusNext.current = null;
    }
  });

  const move = (path: string | undefined) => {
    if (!path) return;
    setActive(path);
    focusNext.current = path;
    refs.current.get(path)?.focus();
  };

  const activate = (i: number) => {
    const r = rows[i];
    if (!r) return;
    setActive(r.node.path);
    if (r.node.isDir) toggle(r.node.path);
    else { setSelected(r.node.path); onOpenFile?.(r.node.path); }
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
      case ' ': activate(i); break;
      default: return;
    }
    e.preventDefault();
  };

  if (error) {
    return (
      <div className={s.status} role="alert">
        <span>{error}</span>
        <button type="button" className={s.retry} onClick={() => void reload()}>Try again</button>
      </div>
    );
  }
  if (rootLoading) return <div className={s.status} role="status">Reading folder…</div>;
  if (empty) return <EmptyState glyph="files-empty" title="This folder is empty" hint="Files you add show up here." />;

  return (
    <div role="tree" aria-label="Files" className={s.tree} onKeyDown={onKeyDown} data-testid="file-tree">
      {rows.map(({ node, level, expanded, loading }) => (
        <div
          key={node.path}
          ref={el => { if (el) refs.current.set(node.path, el); else refs.current.delete(node.path); }}
          role="treeitem"
          aria-level={level}
          aria-expanded={node.isDir ? expanded : undefined}
          aria-selected={selected === node.path}
          aria-busy={loading || undefined}
          tabIndex={node.path === activePath ? 0 : -1}
          className={s.row}
          style={{ '--level': level } as React.CSSProperties}
          data-path={node.path}
          onFocus={() => setActive(node.path)}
          onClick={() => activate(rows.findIndex(r => r.node.path === node.path))}
        >
          <span className={s.chevron} data-open={expanded || undefined} aria-hidden="true">
            {node.isDir && <Icon name="chevron-right" size={12} />}
          </span>
          <Icon name={node.isDir ? (expanded ? 'folder-open' : 'folder') : fileIcon(node.name)} size={13} className={s.icon} />
          <span className={s.name}>{node.name}</span>
        </div>
      ))}
    </div>
  );
}
