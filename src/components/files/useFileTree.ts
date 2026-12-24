import { Channel } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { commands, type FileNode, type FsChange } from '../../shared/bindings';

export interface TreeRow {
  node: FileNode;
  level: number;
  expanded: boolean;
  loading: boolean;
  /** Logical position among this folder's children (WAI-ARIA `aria-posinset`). */
  pos: number;
  /** Logical sibling count, so a windowed tree still reads as a whole (`aria-setsize`). */
  size: number;
}

export function parentOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

function messageOf(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return 'Could not read this folder';
}

/**
 * Lazy per-directory file tree state for one tab. Each folder is read on first expand
 * (`read_directory`, depth 1). `watch_workspace` batches re-read only the folders that changed
 * and are already loaded.
 */
export function useFileTree(tabId: string) {
  const [dirs, setDirs] = useState<Record<string, FileNode[]>>({});
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const expandedRef = useRef<ReadonlySet<string>>(expanded);
  const [loading, setLoading] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const loaded = useRef(new Set<string>());

  const load = useCallback(async (path: string) => {
    setLoading(s => new Set(s).add(path));
    try {
      const nodes = await commands.readDirectory(tabId, path, 1);
      loaded.current.add(path);
      setDirs(d => ({ ...d, [path]: nodes }));
      if (path === '') setError(null);
    } catch (e) {
      if (path === '') setError(messageOf(e));
      else loaded.current.delete(path);
    } finally {
      setLoading(s => { const n = new Set(s); n.delete(path); return n; });
    }
  }, [tabId]);

  useEffect(() => {
    loaded.current = new Set();
    const empty = new Set<string>();
    expandedRef.current = empty;
    setDirs({});
    setExpanded(empty);
    void load('');
    const channel = new Channel<FsChange[]>();
    channel.onmessage = batch => {
      const stale = new Set<string>();
      for (const c of batch) {
        // A change inside a loaded folder invalidates that folder; created/removed folders
        // also invalidate their parent (already covered by the parent of the path).
        const parent = parentOf(c.path);
        if (loaded.current.has(parent)) stale.add(parent);
      }
      stale.forEach(p => void load(p));
    };
    commands.watchWorkspace(tabId, channel).catch(() => { /* watching is best effort */ });
    return () => {
      channel.onmessage = () => {};
      commands.unwatchWorkspace(tabId).catch(() => {});
    };
  }, [tabId, load]);

  const toggle = useCallback((path: string, open?: boolean) => {
    const prev = expandedRef.current;
    const isOpen = prev.has(path);
    const want = open ?? !isOpen;
    if (want === isOpen) return;
    const next = new Set(prev);
    if (want) {
      next.add(path);
      if (!loaded.current.has(path)) void load(path);
    } else next.delete(path);
    expandedRef.current = next;
    setExpanded(next);
  }, [load]);

  const rows: TreeRow[] = [];
  const walk = (path: string, level: number) => {
    const children = dirs[path] ?? [];
    children.forEach((node, i) => {
      const open = node.isDir && expanded.has(node.path);
      rows.push({ node, level, expanded: open, loading: node.isDir && loading.has(node.path), pos: i + 1, size: children.length });
      if (open) walk(node.path, level + 1);
    });
  };
  walk('', 1);

  return { rows, toggle, error, rootLoading: loading.has('') && !dirs[''], empty: !!dirs[''] && dirs[''].length === 0, reload: () => load('') };
}
