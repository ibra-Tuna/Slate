import { useCallback, useEffect, useRef, useState } from 'react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { Icon } from '../../design/icons/Icon';
import { Button } from '../../primitives/Button';
import { ContextMenu } from '../../primitives/ContextMenu';
import type { MenuEntry } from '../../primitives/menuItems';
import { SkeletonRows } from '../../primitives/Skeleton';
import { commands } from '../../shared/bindings';
import type { CheckpointRecord, GitStatus } from '../../shared/bindings';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { EmptyState } from '../layout/EmptyState';
import { gitErrorText, loadCheckpoints, restoreWithUndo, saveCheckpoint } from './historyApi';
import s from './History.module.css';

function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const shortSha = (cp: CheckpointRecord) => (cp.commitSha || cp.id).slice(0, 7);

/** History pane of the left drawer: checkpoints of the open folder, save, and restore with Undo. */
export function HistoryPane() {
  const store = useAppStoreApi();
  const tabId = useAppStore(st => st.activeTabId);
  const rooted = useAppStore(st => !!st.tabs.find(t => t.id === st.activeTabId)?.workspaceRoot);
  const tabIdRef = useRef(tabId);
  tabIdRef.current = tabId;
  const requestSeq = useRef(0);
  const [items, setItems] = useState<CheckpointRecord[] | null>(null);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [listRef] = useAutoAnimate<HTMLUListElement>({ duration: 150, easing: 'ease-out' });

  const reload = useCallback(async () => {
    const target = tabId;
    if (!target) return;
    const seq = ++requestSeq.current;
    const stale = () => seq !== requestSeq.current || tabIdRef.current !== target;
    try {
      const status = await commands.gitStatus(target);
      if (stale()) return;
      setGit(status);
      const list = await loadCheckpoints(target);
      if (stale()) return;
      setItems(list);
      setError(null);
    } catch (e) {
      if (stale()) return;
      setItems([]);
      setError(gitErrorText(e, 'Could not load checkpoints'));
    }
  }, [tabId]);
  useEffect(() => {
    requestSeq.current += 1;
    setItems(null);
    setGit(null);
    setError(null);
    setBusy(false);
    void reload();
    return () => { requestSeq.current += 1; };
  }, [reload]);

  if (!tabId || !rooted) return <EmptyState glyph="history-empty" title="No folder open" hint="Open a folder to save and restore checkpoints." />;

  const save = async () => {
    if (busy || !tabId) return;
    const target = tabId;
    setBusy(true);
    try {
      await saveCheckpoint(store, target, 'Manual checkpoint');
      if (tabIdRef.current === target) await reload();
    } finally {
      if (tabIdRef.current === target) setBusy(false);
    }
  };

  const retry = () => {
    setItems(null);
    setError(null);
    void reload();
  };

  const restore = async (cp: CheckpointRecord) => {
    if (busy || !tabId) return;
    const target = tabId;
    const ok = await store.getState().requestConfirm({
      title: `Restore "${cp.label}"?`,
      body: 'Files in this folder go back to how they were at this checkpoint. Slate saves a safety checkpoint of your current files first, files you never committed to Git and ignored files such as .env are left alone, and you can Undo right after.',
      confirmLabel: 'Restore',
      danger: true,
    });
    if (!ok || tabIdRef.current !== target) return;
    setBusy(true);
    try {
      await restoreWithUndo(store, target, cp, () => { if (tabIdRef.current === target) void reload(); });
    } finally {
      if (tabIdRef.current === target) setBusy(false);
    }
  };

  return (
    <div className={s.pane} data-testid="history-pane">
      <div className={s.toolbar}>
        <p className={s.subtitle}>Restore points</p>
        <Button size="sm" variant="ghost" icon="plus" disabled={busy} onClick={() => void save()}>Save checkpoint</Button>
      </div>
      {git && !git.isRepo && (
        <p className={s.note} role="note">This folder is not a Git repository. Checkpoints are kept in Slate&apos;s own history, so your project folder gets no .git directory.</p>
      )}
      {error && (
        <div className={s.error} role="alert">
          <Icon name="alert-circle" size={14} />
          <span className={s.errorText}>{error}</span>
          <Button size="sm" variant="ghost" icon="refresh" onClick={retry}>Retry</Button>
        </div>
      )}
      {items === null && <SkeletonRows label="Loading checkpoints" count={4} rowHeight={48} />}
      {items !== null && (
        <div className="skeleton-reveal">
          {items.length === 0 && !error && (
            <EmptyState glyph="history-empty" title="No checkpoints yet" hint="Slate saves one before each agent run that edits files." />
          )}
          {items.length > 0 && (
            <ul ref={listRef} className={s.list} aria-label="Checkpoints">
              {items.map((cp, i) => {
                const menuItems: MenuEntry[] = [
                  { id: 'history.restore', label: 'Restore checkpoint', icon: 'history', onSelect: () => void restore(cp) },
                ];
                return (
                  <ContextMenu key={cp.id} items={menuItems}>
                    <li className={s.item} data-context-menu="" data-pre-restore={cp.isPreRestore ? '' : undefined}>
                      <div className={s.meta}>
                        <span className={s.rowTitle}>
                          <span className={s.label} title={cp.label}>{cp.label}</span>
                          {i === 0 && <span className={s.current}>current</span>}
                          {cp.isPreRestore && <span className={s.safety}>Safety copy</span>}
                        </span>
                        <span className={s.metaLine}>
                          <span>{when(cp.createdAt)}</span>
                          <span className={s.sep} aria-hidden="true">·</span>
                          <span className={s.sha}>{shortSha(cp)}</span>
                        </span>
                      </div>
                      <Button size="sm" variant="ghost" disabled={busy} aria-label={`Restore ${cp.label}`} onClick={() => void restore(cp)}>Restore</Button>
                    </li>
                  </ContextMenu>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
