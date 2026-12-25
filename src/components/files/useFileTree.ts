import { Channel } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { commands, type FileNode, type FsChange } from '../../shared/bindings';
import { useOptionalAppStoreApi } from '../../store/StoreProvider';

export interface TreeRow {
  node: FileNode;
  level: number;
  expanded: boolean;
  loading: boolean;
  /** Logical position among this folder's children (WAI-ARIA `aria-posinset`). */
  pos: number;
  /** Logical sibling count, so a windowed tree still reads as a whole (`aria-setsize`). */
  size: number;
  /** CODE-81: per-folder read failure, shown as a Retry row under that folder. */
  error?: string;
  /** CODE-81: folder may be below the global read_directory row (the current backend has no flag yet). */
  more?: boolean;
  retryPath?: string;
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

type DirPayload = FileNode[] | { entries?: FileNode[]; nodes?: FileNode[]; truncated?: boolean; incomplete?: boolean; hasMore?: boolean };

interface NormalizedDir {
  nodes: FileNode[];
  incomplete: boolean;
}

/** Accepts the current FileNode[] and a future `{ entries, truncated }` paged shape (CODE-81). */
function normalizeDir(raw: unknown): NormalizedDir {
  if (Array.isArray(raw)) {
    const flags = raw as unknown as { truncated?: boolean; incomplete?: boolean; hasMore?: boolean };
    return { nodes: raw as FileNode[], incomplete: flags.truncated === true || flags.incomplete === true || flags.hasMore === true };
  }
  const obj = (raw ?? {}) as Exclude<DirPayload, FileNode[]>;
  return {
    nodes: obj.entries ?? obj.nodes ?? [],
    incomplete: obj.truncated === true || obj.incomplete === true || obj.hasMore === true,
  };
}

/**
 * Lazy per-directory file tree state for one tab. Each folder is read on first expand
 * (`read_directory`, depth 1). `watch_workspace` batches re-read only the folders that changed
 * and are already loaded. CODE-81: failures are kept per folder (retryable), expanded folders
 * are remembered per tab in the store, and an incomplete folder listing is surfaced.
 */
export function useFileTree(tabId: string) {
  const store = useOptionalAppStoreApi();
  const [dirs, setDirs] = useState<Record<string, FileNode[]>>({});
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const expandedRef = useRef<ReadonlySet<string>>(expanded);
  const [loading, setLoading] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [incomplete, setIncomplete] = useState<Record<string, boolean>>({});
  const loaded = useRef(new Set<string>());

  const load = useCallback(async (path: string) => {
    setLoading(s => new Set(s).add(path));
    try {
      const raw: unknown = await commands.readDirectory(tabId, path, 1);
      const { nodes, incomplete: cut } = normalizeDir(raw);
      loaded.current.add(path);
      setDirs(d => ({ ...d, [path]: nodes }));
      setIncomplete(prev => ({ ...prev, [path]: cut }));
      setErrors(prev => {
        if (!(path in prev)) return prev;
        const next = { ...prev };
        delete next[path];
        return next;
      });
    } catch (e) {
      loaded.current.delete(path);
      setErrors(prev => ({ ...prev, [path]: messageOf(e) }));
    } finally {
      setLoading(s => { const n = new Set(s); n.delete(path); return n; });
    }
  }, [tabId]);

  useEffect(() => {
    loaded.current = new Set();
    const remembered = store?.getState().expandedFolders[tabId] ?? [];
    const initial = new Set(remembered.filter(p => typeof p === 'string' && p.length > 0));
    expandedRef.current = initial;
    setDirs({});
    setErrors({});
    setIncomplete({});
    setExpanded(initial);
    void load('');
    // CODE-81: reopen the folders this tab had open before the pane was switched away.
    for (const path of initial) void load(path);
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
  }, [tabId, load, store]);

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
    store?.getState().setExpandedFolders(tabId, [...next]);
  }, [load, store, tabId]);

  const rows: TreeRow[] = [];
  const errorRow = (folder: string, message: string, level: number): TreeRow => ({
    node: { path: `${folder}\u0000error`, name: message, isDir: false, children: null },
    level, expanded: false, loading: false, pos: 1, size: 1, error: message, retryPath: folder,
  });
  const moreRow = (folder: string, level: number): TreeRow => ({
    node: { path: `${folder}\u0000more`, name: 'More files not shown', isDir: false, children: null },
    level, expanded: false, loading: false, pos: 1, size: 1, more: true,
  });
  const walk = (path: string, level: number) => {
    const children = dirs[path] ?? [];
    children.forEach((node, i) => {
      const open = node.isDir && expanded.has(node.path);
      rows.push({ node, level, expanded: open, loading: node.isDir && loading.has(node.path), pos: i + 1, size: children.length });
      if (open) {
        const message = errors[node.path];
        if (message) rows.push(errorRow(node.path, message, level + 1));
        else walk(node.path, level + 1);
        if (incomplete[node.path]) rows.push(moreRow(node.path, level + 1));
      }
    });
    if (path === '' && incomplete['']) rows.push(moreRow('', 1));
  };
  walk('', 1);

  return {
    rows, toggle, error: errors[''] ?? null, errors, rootLoading: loading.has('') && !dirs[''],
    empty: !!dirs[''] && dirs[''].length === 0 && !errors[''],
    reload: (path = '') => { void load(path); },
  };
}
