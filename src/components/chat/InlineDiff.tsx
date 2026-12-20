import { useState } from 'react';
import { confirmRevertFile } from '../changes/changesApi';
import { DiffView, diffStats } from '../changes/DiffView';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Button } from '../../primitives/Button';
import { Foldout } from '../../primitives/Foldout';
import type { DiffHunk } from '../../shared/bindings';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import s from './Tools.module.css';

/** Inline result of an edit/write tool: path, +/- counts, hunk count, Revert, Open in Changes. */
export function InlineDiff({ changeId, filePath, hunks }: { changeId: string; filePath: string; hunks: DiffHunk[] }) {
  const store = useAppStoreApi();
  const tabId = useAppStore(st => st.activeTabId);
  const open = useAppStore(st => (tabId && st.changes[tabId] ? st.changes[tabId]!.some(c => c.id === changeId) : true));
  const totalLines = hunks.reduce((n, h) => n + h.lines.length, 0);
  const [show, setShow] = useState(totalLines <= 15);
  const { add, remove } = diffStats(hunks);
  const openInChanges = () => {
    const st = store.getState();
    st.setRightDrawerTab('changes');
    if (!st.settings.ui.inspectorOpen) st.toggleInspector();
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
          <Button size="sm" variant="ghost" disabled={!open} onClick={() => void confirmRevertFile(store, { id: changeId, filePath, hunks })}>{open ? 'Revert' : 'Reverted'}</Button>
        </span>
      </div>
      <Foldout open={show} contentClassName={s.diffBody} role="region" label={`Diff for ${filePath}`}>
        <DiffView hunks={hunks} mode="unified" />
      </Foldout>
    </div>
  );
}
