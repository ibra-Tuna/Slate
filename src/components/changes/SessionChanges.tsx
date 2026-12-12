import { useEffect, useMemo, useState } from 'react';
import { activeConversationId, messagesOf } from '../../store/slices/chat';
import { changesOf } from '../../store/slices/approvals';
import { Button } from '../../primitives/Button';
import { Segmented } from '../../primitives/Segmented';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { EmptyState } from '../layout/EmptyState';
import { createCheckpointQuiet } from '../history/historyApi';
import { refreshChanges, revertAllChanges, revertChangeFile, revertChangeHunk } from './changesApi';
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
  const [scope, setScope] = useState<Scope>('session');
  useEffect(() => { if (tabId) void refreshChanges(store, tabId); }, [store, tabId]);

  const list = useMemo(() => all.filter(c => (!conversationId || c.conversationId === conversationId) && (scope === 'session' || c.timestamp >= lastUserAt)), [all, conversationId, scope, lastUserAt]);
  const totals = useMemo(() => list.reduce((t, c) => { const d = diffStats(c.hunks); return { add: t.add + d.add, remove: t.remove + d.remove }; }, { add: 0, remove: 0 }), [list]);

  const revertAll = async () => {
    if (!conversationId) return;
    const ok = await store.getState().requestConfirm({ title: 'Revert all changes?', body: `${list.length} ${list.length === 1 ? 'file' : 'files'} will be restored to how they were before Slate edited them. Slate saves a checkpoint of the current files first, so you can bring them back from History.`, confirmLabel: 'Revert all', danger: true });
    if (ok) {
      if (tabId) await createCheckpointQuiet(tabId, 'before revert all');
      await revertAllChanges(store, conversationId);
    }
  };

  if (all.length === 0) return <EmptyState glyph="all-reviewed" title="No changes yet" hint="Edits Slate makes in this session appear here, ready to keep or revert." />;
  return (
    <div className={s.pane} data-testid="session-changes">
      <div className={s.bar}>
        <Segmented<Scope> label="Scope" value={scope} onChange={setScope} options={[{ value: 'session', label: 'This session' }, { value: 'turn', label: 'Last turn' }]} />
        <Segmented<DiffMode> label="Diff layout" value={mode} onChange={m => store.getState().setDiffMode(m)} options={[{ value: 'unified', label: 'Unified' }, { value: 'split', label: 'Split' }]} />
      </div>
      <div className={s.summary}>
        <span>{list.length} {list.length === 1 ? 'file' : 'files'} · <span className={s.add}>+{totals.add}</span> <span className={s.del}>−{totals.remove}</span></span>
        <Button size="sm" variant="secondary" disabled={list.length === 0} onClick={() => void revertAll()}>Revert all</Button>
      </div>
      <div className={s.files}>
        {list.map(c => {
          const d = diffStats(c.hunks);
          return (
            <article key={c.id} className={s.file} aria-label={c.filePath}>
              <header className={s.fileHead}>
                <code className={s.path} title={c.filePath}>{c.filePath}</code>
                <span className={s.counts}><span className={s.add}>+{d.add}</span> <span className={s.del}>−{d.remove}</span></span>
                <Button size="sm" variant="ghost" onClick={() => void revertChangeFile(store, c.id)} aria-label={`Revert ${c.filePath}`}>Revert file</Button>
              </header>
              <DiffView hunks={c.hunks} mode={mode} onRevertHunk={i => void revertChangeHunk(store, c.id, i)} />
            </article>
          );
        })}
        {list.length === 0 && <p className={s.none}>No edits in the last turn.</p>}
      </div>
    </div>
  );
}
