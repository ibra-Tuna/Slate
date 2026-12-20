import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { chatControllerFor } from '../../chat/chatController';
import { messageText } from '../../chat/messages';
import { Icon } from '../../design/icons/Icon';
import { VisuallyHidden } from '../../primitives/VisuallyHidden';
import { activeConversationId, messagesOf } from '../../store/slices/chat';
import { isBusy, streamOf } from '../../store/slices/stream';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { MessageItem } from './MessageItem';
import s from './Message.module.css';

const NEAR = 48;

/**
 * Transcript. Follows the stream while the reader stays at the bottom; scrolling up lets go
 * and shows a Latest pill. A polite live region announces start/finish, never per token.
 */
export function MessageList() {
  const store = useAppStoreApi();
  const tabId = useAppStore(st => st.activeTabId);
  const conversationId = useAppStore(st => activeConversationId(st, st.activeTabId));
  const messages = useAppStore(st => messagesOf(st, activeConversationId(st, st.activeTabId)));
  const stream = useAppStore(st => streamOf(st, st.activeTabId));
  const busy = isBusy(stream);
  const ref = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [away, setAway] = useState(false);
  const editingId = useAppStore(st => st.editingMessageId);
  const approvals = useAppStore(st => st.approvals.filter(a => a.tabId === st.activeTabId).length);
  const ctl = chatControllerFor(store);

  const toBottom = useCallback(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
    following.current = true;
    setAway(false);
  }, []);

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR;
    following.current = near;
    setAway(!near);
  };

  // New thread or a freshly sent turn pins to the bottom.
  useEffect(() => { toBottom(); }, [conversationId, toBottom]);
  const last = messages[messages.length - 1];
  const lastLen = last ? last.blocks.reduce((n, b) => n + ('content' in b ? b.content.length : 0), 0) : 0;
  useLayoutEffect(() => {
    if (following.current) {
      const el = ref.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, lastLen, last?.status, busy]);
  useEffect(() => { if (busy) toBottom(); }, [busy, stream.messageId, toBottom]);

  const retry = useCallback((id: string) => tabId && ctl.regenerate(tabId, id), [ctl, tabId]);
  const cont = useCallback((id: string) => tabId && ctl.continueReply(tabId, id), [ctl, tabId]);

  const pick = useCallback((id: string, i: number) => { if (tabId) ctl.selectVariant(tabId, id, i); }, [ctl, tabId]);
  const edit = useCallback((id: string) => store.getState().setEditing(id), [store]);
  const saveEdit = useCallback((id: string, text: string) => { if (tabId) ctl.editAndResend(tabId, id, text); }, [ctl, tabId]);
  const cancelEdit = useCallback(() => store.getState().setEditing(null), [store]);

  // One polite announcement per state change, never per token. Approvals win: they block work.
  const announce = approvals > 0
    ? `${approvals} ${approvals === 1 ? 'approval' : 'approvals'} waiting`
    : busy
      ? 'Slate is replying'
      : last?.status === 'error'
        ? 'Reply failed'
        : last?.status === 'stopped'
          ? 'Reply stopped'
          : last?.role === 'assistant' && messageText(last) ? 'Reply complete' : '';

  return (
    <div className={s.listWrap} data-approvals={approvals > 0 ? '' : undefined}>
      <div ref={ref} className={s.list} onScroll={onScroll} role="log" aria-live="off" aria-label="Conversation" aria-busy={busy} tabIndex={-1} data-testid="message-list">
        <div className={s.inner}>
          {messages.map((m, i) => (
            <MessageItem key={m.id} message={m} streaming={busy && stream.messageId === m.id}
              live={i >= messages.length - 2} onRetry={retry} onContinue={cont}
              editing={editingId === m.id} canEdit={!busy} onEdit={edit} onSaveEdit={saveEdit} onCancelEdit={cancelEdit} onVariant={pick} busy={busy} />
          ))}
        </div>
      </div>
      <VisuallyHidden><span role="status" aria-live="polite" data-testid="chat-status">{announce}</span></VisuallyHidden>
      <AnimatePresence initial={false}>
        {away && (
          <m.button
            layout
            type="button"
            className={s.latest}
            onClick={toBottom}
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
          >
            <Icon name="arrow-down" size={12} /><span className={s.latestLabel}>Latest</span>
          </m.button>
        )}
      </AnimatePresence>
    </div>
  );
}
