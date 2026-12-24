import { useEffect, useMemo } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Button } from '../../primitives/Button';
import { Kbd } from '../../primitives/Kbd';
import { matches } from '../../lib/shortcuts';
import { useAppStore } from '../../store/StoreProvider';
import s from './Tools.module.css';

const approvalKey = (a: { runId: string; callId: string }) => `${a.runId}:${a.callId}`;

function focusOldest(first: { runId: string; callId: string } | undefined, tries = 3) {
  if (!first) return;
  const el = document.querySelector<HTMLElement>(`[data-approval="${CSS.escape(approvalKey(first))}"]`);
  if (!el) {
    if (tries > 0) requestAnimationFrame(() => focusOldest(first, tries - 1));
    return;
  }
  el.scrollIntoView({ block: 'center' });
  el.focus();
}

/** Strip above the composer: "2 approvals · Review". Ctrl+Shift+A focuses the oldest card. */
export function ActivityTray() {
  const all = useAppStore(st => st.approvals);
  const tabId = useAppStore(st => st.activeTabId);
  const list = useMemo(() => all.filter(a => a.tabId === tabId), [all, tabId]);
  const first = list[0];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || !first) return;
      if (matches(e, 'Mod+Shift+A')) { e.preventDefault(); focusOldest(first); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [first]);
  return (
    <AnimatePresence initial={false}>
      {list.length > 0 && (
        <m.div
          key="activity-tray"
          className={s.tray}
          role="group"
          aria-label="Pending approvals"
          data-testid="activity-tray"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <AnimatedIcon name="approval-needed" size={16} className="si-tone-warn" />
          <span>{list.length} {list.length === 1 ? 'approval' : 'approvals'}</span>
          <span aria-hidden="true">·</span>
          <Button size="sm" variant="ghost" onClick={() => focusOldest(first)}>Review <Kbd combo="Ctrl+Shift+A" /></Button>
        </m.div>
      )}
    </AnimatePresence>
  );
}
