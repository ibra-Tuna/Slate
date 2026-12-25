import { useEffect, useMemo } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { focusOldestApproval } from '../../lib/approvalFocus';
import { matches } from '../../lib/shortcuts';
import { Button } from '../../primitives/Button';
import { Kbd } from '../../primitives/Kbd';
import { activeConversationId } from '../../store/slices/chat';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { useVoiceStore } from '../../voice/voiceStore';
import s from './Tools.module.css';

/** Strip above the composer: "2 approvals · Review". Ctrl+Shift+A focuses the oldest card. */
export function ActivityTray() {
  const store = useAppStoreApi();
  const all = useAppStore(st => st.approvals);
  const tabId = useAppStore(st => st.activeTabId);
  const conversationId = useAppStore(st => activeConversationId(st));
  const list = useMemo(() => all.filter(a => a.tabId === tabId), [all, tabId]);
  const first = list[0];
  const otherThread = !!first && first.conversationId !== conversationId;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || !first) return;
      if (matches(e, 'Mod+Shift+A')) {
        e.preventDefault();
        // UI-4: minimize voice mode first so the approval card is visible before Enter can approve it.
        const voice = useVoiceStore.getState();
        if (voice.open && !voice.minimized) useVoiceStore.setState({ minimized: true });
        void focusOldestApproval(store, first);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [first, store]);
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
          <span>{list.length} {list.length === 1 ? 'approval' : 'approvals'}{otherThread ? ' in another thread' : ''}</span>
          <span aria-hidden="true">·</span>
          <Button size="sm" variant="ghost" onClick={() => void focusOldestApproval(store, first)}>Review <Kbd combo="Ctrl+Shift+A" /></Button>
        </m.div>
      )}
    </AnimatePresence>
  );
}
