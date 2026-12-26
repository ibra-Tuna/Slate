import { useCallback, useEffect, useRef, useState } from 'react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { Icon } from '../../design/icons/Icon';
import { Button } from '../../primitives/Button';
import { ContextMenu } from '../../primitives/ContextMenu';
import { IconButton } from '../../primitives/IconButton';
import type { MenuEntry } from '../../primitives/menuItems';
import { SkeletonRows } from '../../primitives/Skeleton';
import { commands } from '../../shared/bindings';
import type { CheckpointRecord, CheckpointUsage, GitStatus } from '../../shared/bindings';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { formatBytes } from '../../chat/composerAttachments';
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
  const [usage, setUsage] = useState<CheckpointUsage | null>(null);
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
      void commands.checkpointUsage(target)
        .then(u => { if (!stale()) setUsage(u); })
        .catch(() => { if (!stale()) setUsage(null); });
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
    setUsage(null);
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

  // CODE-28: delete checkpoints older than the newest 50 (the list always shows at most 50).
  const deleteOld = async () => {
    if (busy || !tabId) return;
    const target = tabId;
    const space = usage ? formatBytes(usage.bytes) : 'the space they use';
    const ok = await store.getState().requestConfirm({
      title: 'Delete old checkpoints?',
      body: `Checkpoints older than the newest 50 are removed from this folder. Slate currently uses ${space} for checkpoints in this project; the newest 50 can still be restored.`,
      confirmLabel: 'Delete old checkpoints',
      danger: true,
    });
    if (!ok || tabIdRef.current !== target) return;
    setBusy(true);
    try {
      const res = await commands.deleteOldCheckpoints(target, 50);
      if (tabIdRef.current !== target) return;
      if (res.deleted > 0) {
        store.getState().pushToast({ message: `Deleted ${res.deleted} old checkpoint${res.deleted === 1 ? '' : 's'} (${formatBytes(res.freedBytes)} freed).`, tone: 'neutral' });
      } else {
        store.getState().pushToast({ message: 'No old checkpoints to delete.', tone: 'neutral' });
      }
      await reload();
    } catch (e) {
      if (tabIdRef.current === target) setError(gitErrorText(e, 'Could not delete old checkpoints'));
    } finally {
      if (tabIdRef.current === target) setBusy(false);
    }
  };

  const restore = async (cp: CheckpointRecord) => {
    if (busy || !tabId) return;
    const target = tabId;
    // CODE-23: tell the user which large files or nested repositories the checkpoint left out.
    const skipped = cp.skippedPaths ?? [];
    const skipNote = skipped.length
      ? ` This checkpoint left out ${skipped.length} path${skipped.length === 1 ? '' : 's'} (too large or a nested repository): ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ', …' : ''}.`
      : '';
    const ok = await store.getState().requestConfirm({
      title: `Restore "${cp.label}"?`,
      body: `Files in this folder go back to how they were at this checkpoint. Slate saves a safety checkpoint of your current files first. Files made since then are removed and uncommitted changes go back to their old contents; both are kept in the safety copy and can be Undo right after. Ignored files such as .env stay.${skipNote}`,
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
    <div className={s.pane} data-testid="history-pane" data-pane="history">
      <div className={s.toolbar}>
        <div className={s.summary}>
          <span className={s.subtitle}>Restore points</span>
          {usage && <span className={s.usage} data-testid="checkpoint-usage">{usage.count} · {formatBytes(usage.bytes)}</span>}
        </div>
        <div className={s.actions}>
          <Button size="sm" variant="secondary" icon="plus" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save checkpoint'}</Button>
          <IconButton
            icon="trash"
            size="sm"
            variant="outline"
            label="Delete old checkpoints"
            disabled={busy || !usage || usage.count <= 50}
            onClick={() => void deleteOld()}
          />
        </div>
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
              {(() => { const latestId = items.find(cp => !cp.isPreRestore)?.id; return items.map((cp) => {
                const menuItems: MenuEntry[] = [
                  { id: 'history.restore', label: 'Restore checkpoint', icon: 'history', onSelect: () => void restore(cp) },
                ];
                return (
                  <ContextMenu key={cp.id} items={menuItems}>
                    <li className={s.item} data-context-menu="" data-pre-restore={cp.isPreRestore ? '' : undefined}>
                      <div className={s.meta}>
                        <span className={s.rowTitle}>
                          <span className={s.label} title={cp.label}>{cp.label}</span>
                          {cp.id === latestId && !cp.isPreRestore && <span className={s.current} title="Newest saved checkpoint">Latest</span>}
                          {cp.isPreRestore && <span className={s.safety}>Safety copy</span>}
                          {!!cp.skippedPaths?.length && <span className={s.safety} title={cp.skippedPaths.join('\n')}>{cp.skippedPaths.length} skipped</span>}
                        </span>
                        <span className={s.metaLine}>
                          <span>{when(cp.createdAt)}</span>
                          <span className={s.sep} aria-hidden="true">·</span>
                          <span className={s.sha}>{shortSha(cp)}</span>
                        </span>
                      </div>
                      <Button size="sm" variant="ghost" disabled={busy} aria-label={`Restore ${cp.label}`} data-pane-first="" onClick={() => void restore(cp)}>Restore</Button>
                    </li>
                  </ContextMenu>
                );
              }); })()}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
