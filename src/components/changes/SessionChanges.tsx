import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { AnimatePresence, m } from 'motion/react';
import { respondApproval } from '../../agent/agentClient';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { activeConversationId, messagesOf } from '../../store/slices/chat';
import { changesOf } from '../../store/slices/approvals';
import { Button } from '../../primitives/Button';
import { SkeletonRows } from '../../primitives/Skeleton';
import { Segmented } from '../../primitives/Segmented';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { EmptyState } from '../layout/EmptyState';
import { createCheckpointQuiet } from '../history/historyApi';
import { confirmRevertFile, confirmRevertHunk, refreshChanges, revertAllChanges } from './changesApi';
import { DiffView, diffStats, type DiffMode } from './DiffView';
import s from './Changes.module.css';

type Scope = 'session' | 'turn';

/** Changes tab: every open edit of the conversation, per-hunk and per-file revert, Revert all (confirmed). */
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
  const [approved, setApproved] = useState<ReadonlySet<string>>(new Set());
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
  const totals = useMemo(() => list.reduce((t, c) => { const d = diffStats(c.hunks); return { add: t.add + d.add, remove: t.remove + d.remove }; }, { add: 0, remove: 0 }), [list]);

  const revertAll = async () => {
    if (!conversationId) return;
    const ok = await store.getState().requestConfirm({ title: 'Revert all changes?', body: `${list.length} ${list.length === 1 ? 'file' : 'files'} will be restored to how they were before Slate edited them. Slate saves a checkpoint of the current files first, so you can bring them back from History.`, confirmLabel: 'Revert all', danger: true });
    if (!ok) return;
    const safety = tabId ? await createCheckpointQuiet(tabId, 'before revert all') : null;
    if (!safety) {
      store.getState().pushToast({ message: 'Could not save a safety checkpoint, so nothing was reverted.', tone: 'danger' });
      return;
    }
    await revertAllChanges(store, conversationId);
  };

  const allApproved = list.length > 0 && list.every(c => approved.has(c.id));
  const approve = () => {
    for (const a of pending) void respondApproval(store, a.runId, a.callId, 'allowOnce');
    setApproved(new Set([...approved, ...list.map(c => c.id)]));
  };
  const jumpToFiles = () => { const el = filesRef.current; if (el) { el.scrollTo({ top: 0 }); el.querySelector<HTMLElement>('article')?.focus(); } };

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
        <span>{list.length} {list.length === 1 ? 'file' : 'files'} · <span className={s.add}>+{totals.add}</span> <span className={s.del}>−{totals.remove}</span></span>
        {phase === 'error' && <span className={s.stale} role="status"><Icon name="alert" size={12} /> Showing the last known changes</span>}
      </div>
      <div className={s.files} ref={setFilesNode}>
        {list.map(c => {
          const d = diffStats(c.hunks);
          return (
            <article key={c.id} className={s.file} aria-label={c.filePath} tabIndex={-1}>
              <header className={s.fileHead}>
                <Icon name="file-code" size={14} className={s.fileIcon} />
                <code className={s.path} title={c.filePath}>{c.filePath}</code>
                <span className={s.counts}><span className={s.add}>+{d.add}</span> <span className={s.del}>−{d.remove}</span></span>
                <Button size="sm" variant="ghost" onClick={() => void confirmRevertFile(store, c)} aria-label={`Revert ${c.filePath}`}>Revert file</Button>
              </header>
              <DiffView hunks={c.hunks} mode={mode} onRevertHunk={i => void confirmRevertHunk(store, c, i)} />
            </article>
          );
        })}
        {list.length === 0 && <p className={s.none}>No edits in the last turn.</p>}
        <AnimatePresence initial={false}>
          {(pending.length > 0 || allApproved) && (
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
                ? <><AnimatedIcon name="approval-needed" size={16} /><span>Waiting for approval · {pending.length} {pending.length === 1 ? 'call' : 'calls'}</span></>
                : <><AnimatedIcon name="approved" size={14} play={1} /><span>Approved · applying {list.length} {list.length === 1 ? 'file' : 'files'}</span></>}
            </m.div>
          )}
        </AnimatePresence>
      </div>
      <footer className={s.foot} role="toolbar" aria-label="Review actions">
        <Button size="sm" variant="ghost" icon="pencil" onClick={jumpToFiles}>Changes</Button>
        <Button size="sm" variant="ghost" icon="x" disabled={list.length === 0} onClick={() => void revertAll()}>Reject</Button>
        <Button size="sm" variant="primary" className={s.footPrimary} disabled={list.length === 0 || allApproved} onClick={approve}>
          <AnimatedIcon name="check-draw" size={14} play={allApproved ? 1 : undefined} />Approve
        </Button>
      </footer>
    </m.div>
  );
}
