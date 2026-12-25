import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { AnimatePresence, m } from 'motion/react';
import { focusOldestApproval } from '../../lib/approvalFocus';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { activeConversationId, messagesOf } from '../../store/slices/chat';
import { changesOf } from '../../store/slices/approvals';
import { Button } from '../../primitives/Button';
import { SkeletonRows } from '../../primitives/Skeleton';
import { Segmented } from '../../primitives/Segmented';
import type { FileChangeRecord } from '../../shared/bindings';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { EmptyState } from '../layout/EmptyState';
import { createCheckpointQuiet } from '../history/historyApi';
import { confirmRevertGroup, confirmRevertHunk, refreshChanges, revertAllChanges, revertTurnChanges } from './changesApi';
import { DiffView, diffStats, type DiffMode } from './DiffView';
import s from './Changes.module.css';

type Scope = 'session' | 'turn';
interface FileGroup { filePath: string; changes: FileChangeRecord[] }
const OPEN_FILES = 20;

/** Stable per-change diff wrapper so one new edit does not redraw every other file (SPEED-3). */
const ChangeDiff = memo(function ChangeDiff({ change, mode }: { change: FileChangeRecord; mode: DiffMode }) {
  const store = useAppStoreApi();
  const onRevertHunk = useCallback((index: number) => { void confirmRevertHunk(store, change, index); }, [store, change]);
  return <DiffView hunks={change.hunks} mode={mode} revertedHunks={change.revertedHunks} onRevertHunk={onRevertHunk} />;
});

/**
 * Review tab: every open edit of the conversation, grouped by file (newest first), with
 * per-hunk/per-file revert and Revert all. Approve only marks edits as reviewed; it never
 * responds to waiting agent approvals that the panel does not show (UI-1, UI-12).
 */
export function SessionChanges() {
  const store = useAppStoreApi();
  const tabId = useAppStore(st => st.activeTabId);
  const conversationId = useAppStore(st => activeConversationId(st));
  const all = useAppStore(st => changesOf(st, st.activeTabId));
  const lastUserAt = useAppStore(st => [...messagesOf(st, activeConversationId(st))].reverse().find(m => m.role === 'user')?.timestamp ?? '');
  const mode = useAppStore(st => st.diffMode);
  const approvals = useAppStore(st => st.approvals);
  const pending = useMemo(() => approvals.filter(a => a.tabId === tabId), [approvals, tabId]);
  const [scope, setScope] = useState<Scope>('session');
  const [extraOpen, setExtraOpen] = useState<ReadonlySet<string>>(new Set());
  const [reviewed, setReviewed] = useState<ReadonlySet<string>>(new Set());
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const filesRef = useRef<HTMLDivElement>(null);
  const [animateFiles] = useAutoAnimate<HTMLDivElement>({ duration: 150, easing: 'ease-out' });
  const setFilesNode = useCallback((el: HTMLDivElement | null) => {
    filesRef.current = el;
    animateFiles(el);
  }, [animateFiles]);
  useEffect(() => {
    if (!tabId) { setPhase('ready'); return; }
    let live = true;
    setPhase('loading');
    void refreshChanges(store, tabId).then(ok => { if (live) setPhase(ok ? 'ready' : 'error'); });
    return () => { live = false; };
  }, [store, tabId, attempt]);

  const list = useMemo(() => all.filter(c => (!conversationId || c.conversationId === conversationId) && (scope === 'session' || c.timestamp >= lastUserAt)), [all, conversationId, scope, lastUserAt]);
  // Group repeated edits of one file into one card, newest first (CODE-70).
  const groups = useMemo<FileGroup[]>(() => {
    const map = new Map<string, FileChangeRecord[]>();
    for (const c of [...list].sort((a, b) => b.timestamp.localeCompare(a.timestamp))) {
      const arr = map.get(c.filePath);
      if (arr) arr.push(c); else map.set(c.filePath, [c]);
    }
    return [...map.entries()].map(([filePath, changes]) => ({ filePath, changes }));
  }, [list]);
  const totals = useMemo(() => groups.reduce((t, g) => {
    for (const c of g.changes) {
      const d = diffStats(c.hunks, c.revertedHunks);
      t.add += d.add; t.remove += d.remove;
    }
    return t;
  }, { add: 0, remove: 0 }), [groups]);
  const fileCount = groups.length;
  const allReviewed = list.length > 0 && list.every(c => reviewed.has(c.id));

  const revertAll = async () => {
    if (!conversationId || !tabId) return;
    const title = scope === 'turn' ? 'Revert the last turn?' : 'Revert the whole session?';
    const what = scope === 'turn' ? 'The edits from the last turn' : 'Every open edit in this session';
    const ok = await store.getState().requestConfirm({
      title,
      body: `${what} (${fileCount} ${fileCount === 1 ? 'file' : 'files'}) will be restored to how it was before Slate edited it. Slate saves a checkpoint of the current files first, so you can bring them back from History.`,
      confirmLabel: 'Revert all',
      danger: true,
    });
    if (!ok) return;
    const safety = await createCheckpointQuiet(tabId, 'before revert all');
    if (!safety) {
      store.getState().pushToast({ message: 'Could not save a safety checkpoint, so nothing was reverted.', tone: 'danger' });
      return;
    }
    if (scope === 'turn') await revertTurnChanges(store, list, conversationId);
    else await revertAllChanges(store, conversationId);
  };

  // Marking reviewed is purely local: it NEVER resolves a pending agent approval (UI-1).
  const markReviewed = () => {
    setReviewed(new Set([...reviewed, ...list.map(c => c.id)]));
  };

  if (phase === 'loading' && all.length === 0) return <SkeletonRows className={s.loading} label="Loading changes" count={3} rowHeight={96} />;
  if (phase === 'error' && all.length === 0) {
    return (
      <div className={s.loadError} role="status">
        <Icon name="alert" size={13} />
        <span>Could not load changes for this tab.</span>
        <Button size="sm" variant="ghost" onClick={() => setAttempt(n => n + 1)}>Retry</Button>
      </div>
    );
  }
  if (all.length === 0) return <EmptyState glyph="all-reviewed" title="No changes yet" hint="Edits Slate makes in this session appear here, ready to keep or revert." />;
  return (
    <m.div
      className={s.pane}
      data-testid="session-changes"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
    >
      <div className={s.bar}>
        <Segmented<Scope> label="Scope" value={scope} onChange={setScope} options={[{ value: 'session', label: 'This session' }, { value: 'turn', label: 'Last turn' }]} />
        <Segmented<DiffMode> label="Diff layout" value={mode} onChange={m => store.getState().setDiffMode(m)} options={[{ value: 'unified', label: 'Unified' }, { value: 'split', label: 'Split' }]} />
      </div>
      <div className={s.summary}>
        <span>{fileCount} {fileCount === 1 ? 'file' : 'files'} · <span className={s.add}>+{totals.add}</span> <span className={s.del}>−{totals.remove}</span></span>
        {phase === 'error' && <span className={s.stale} role="status"><Icon name="alert" size={12} /> Showing the last known changes</span>}
      </div>
      <div className={s.files} ref={setFilesNode}>
        {groups.map((g, gi) => {
          const groupStats = g.changes.reduce((t, c) => { const d = diffStats(c.hunks, c.revertedHunks); return { add: t.add + d.add, remove: t.remove + d.remove }; }, { add: 0, remove: 0 });
          const folded = gi >= OPEN_FILES && !extraOpen.has(g.filePath);
          const toggleFolded = () => setExtraOpen(prev => {
            const next = new Set(prev);
            if (next.has(g.filePath)) next.delete(g.filePath); else next.add(g.filePath);
            return next;
          });
          return (
            <article key={g.filePath} className={s.file} aria-label={g.filePath} tabIndex={-1}>
              <header className={s.fileHead}>
                <Icon name="file-code" size={14} className={s.fileIcon} />
                <code className={s.path} title={g.filePath}>{g.filePath}</code>
                <span className={s.counts}><span className={s.add}>+{groupStats.add}</span> <span className={s.del}>−{groupStats.remove}</span></span>
                {gi >= OPEN_FILES && (
                  <Button size="sm" variant="ghost" aria-expanded={!folded} onClick={toggleFolded} aria-label={`${folded ? 'Show' : 'Hide'} diff for ${g.filePath}`}>
                    {folded ? 'Show diff' : 'Hide diff'}
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => void confirmRevertGroup(store, g.filePath, g.changes)} aria-label={`Revert ${g.filePath}`}>Revert file</Button>
              </header>
              {!folded && g.changes.map((c, i) => (
                <div key={c.id} className={s.editBlock}>
                  {g.changes.length > 1 && (
                    <div className={s.editLabel}>Edit {g.changes.length - i} of {g.changes.length}</div>
                  )}
                  <ChangeDiff change={c} mode={mode} />
                </div>
              ))}
            </article>
          );
        })}
        {list.length === 0 && <p className={s.none}>No edits in the last turn.</p>}
        <AnimatePresence initial={false}>
          {(pending.length > 0 || allReviewed) && (
            <m.div
              layout
              key="changes-status"
              className={s.status}
              role="status"
              data-tone={pending.length > 0 ? 'warn' : 'ok'}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98 }}
            >
              {pending.length > 0
                ? (
                  <>
                    <AnimatedIcon name="approval-needed" size={16} />
                    <span>Waiting for approval · {pending.length} {pending.length === 1 ? 'call' : 'calls'}</span>
                    <Button size="sm" variant="ghost" onClick={() => void focusOldestApproval(store, pending[0])}>Review</Button>
                  </>
                )
                : <><AnimatedIcon name="approved" size={14} play={1} /><span>Reviewed · {fileCount} {fileCount === 1 ? 'file' : 'files'}</span></>}
            </m.div>
          )}
        </AnimatePresence>
      </div>
      <footer className={s.foot} role="toolbar" aria-label="Review actions">
        <Button size="sm" variant="ghost" icon="x" disabled={list.length === 0} onClick={() => void revertAll()}>Revert all</Button>
        <Button size="sm" variant="primary" className={s.footPrimary} disabled={list.length === 0 || allReviewed} onClick={markReviewed}>
          <AnimatedIcon name="check-draw" size={14} play={allReviewed ? 1 : undefined} />Mark as reviewed
        </Button>
      </footer>
    </m.div>
  );
}
