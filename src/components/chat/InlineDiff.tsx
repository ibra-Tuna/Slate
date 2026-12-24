import { Suspense, useState } from 'react';
import { lazyPreload } from '../../lib/lazyPreload';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Button } from '../../primitives/Button';
import { Foldout } from '../../primitives/Foldout';
import type { DiffHunk } from '../../shared/bindings';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { inspectorVisible } from '../../store/slices/layout';
import s from './Tools.module.css';

const DiffView = lazyPreload(() => import('../changes/DiffView').then(m => ({ default: m.DiffView }))).Component;

/** Inline result of an edit/write tool: path, +/- counts, hunk count, Revert, Open in Changes. */
export function InlineDiff({ changeId, filePath, hunks }: { changeId: string; filePath: string; hunks: DiffHunk[] }) {
  const store = useAppStoreApi();
  const tabId = useAppStore(st => st.activeTabId);
  const open = useAppStore(st => (tabId && st.changes[tabId] ? st.changes[tabId]!.some(c => c.id === changeId) : true));
  const totalLines = hunks.reduce((n, h) => n + h.lines.length, 0);
  const [show, setShow] = useState(totalLines <= 15);
  const { add, remove } = hunks.reduce((t, h) => {
    for (const l of h.lines) { if (l.kind === 'add') t.add++; else if (l.kind === 'remove') t.remove++; }
    return t;
  }, { add: 0, remove: 0 });
  const openInChanges = () => {
    const st = store.getState();
    st.setRightDrawerTab('changes');
    if (!inspectorVisible(st)) st.toggleInspector();
  };
  const revert = () => {
    void import('../changes/changesApi').then(m => m.confirmRevertFile(store, { id: changeId, filePath, hunks }));
  };
  return (
    <div className={s.diff} data-testid="inline-diff" data-reverted={open ? undefined : ''}>
      <div className={s.diffHead}>
        <button type="button" className={s.diffToggle} aria-expanded={show} onClick={() => setShow(v => !v)} aria-label={`${filePath}, ${show ? 'collapse' : 'expand'} diff`}>
          <AnimatedIcon name="chevron-toggle" size={12} className={s.chev} state={show ? 'expanded' : 'collapsed'} />
          <code className={s.diffPath}>{filePath}</code>
        </button>
        <span className={s.counts}><span className={s.add}>+{add}</span> <span className={s.del}>−{remove}</span> · {hunks.length} {hunks.length === 1 ? 'hunk' : 'hunks'}</span>
        <span className={s.diffActions}>
          <Button size="sm" variant="ghost" onClick={openInChanges}>Open in Changes</Button>
          <Button size="sm" variant="ghost" disabled={!open} onClick={revert}>{open ? 'Revert' : 'Reverted'}</Button>
        </span>
      </div>
      <Foldout open={show} contentClassName={s.diffBody} role="region" label={`Diff for ${filePath}`}>
        <Suspense fallback={null}>
          <DiffView hunks={hunks} mode="unified" />
        </Suspense>
      </Foldout>
    </div>
  );
}
