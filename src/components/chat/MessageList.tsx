import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { chatControllerFor } from '../../chat/chatController';
import { messageText } from '../../chat/messages';
import { Icon } from '../../design/icons/Icon';
import { ErrorBoundary } from '../../primitives/ErrorBoundary';
import { VisuallyHidden } from '../../primitives/VisuallyHidden';
import type { ChatMessage } from '../../shared/bindings';
import { activeConversationId, messagesOf } from '../../store/slices/chat';
import { isBusy, streamOf } from '../../store/slices/stream';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { MessageItem } from './MessageItem';
import s from './Message.module.css';

const NEAR = 48;
const PAGE = 100;

/** Plain-text fallback for a message whose rich rendering failed: the reply stays readable. */
function PlainMessage({ message }: { message: ChatMessage }) {
  const text = messageText(message);
  return (
    <article className={`${s.msg} ${message.role === 'user' ? s.user : s.assistant}`} data-role={message.role} aria-label={message.role === 'user' ? 'You' : 'Slate'}>
      <div className={s.body}>
        <div className={s.plain}>{text || 'This message could not be displayed.'}</div>
      </div>
    </article>
  );
}

/**
 * Transcript. Follows the stream while the reader stays at the bottom; scrolling up lets go
 * and shows a Jump to latest bar with an unread count. A polite live region announces
 * start/finish, never per token.
 */
export function MessageList() {
  const store = useAppStoreApi();
  const tabId = useAppStore(st => st.activeTabId);
  const conversationId = useAppStore(st => activeConversationId(st, st.activeTabId));
  const messages = useAppStore(st => messagesOf(st, activeConversationId(st, st.activeTabId)));
  const stream = useAppStore(st => streamOf(st, st.activeTabId));
  const busy = isBusy(stream);
  const ref = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastUserAction = useRef(0);
  const [away, setAway] = useState(false);
  const [arrived, setArrived] = useState(0);
  const prevCount = useRef<{ conversationId: string | null; count: number }>({ conversationId, count: 0 });
  // SPEED-3: very long chats render the latest 100 messages; earlier ones load while scrolling up.
  const [visibleCount, setVisibleCount] = useState(PAGE);
  const pendingPrepend = useRef<{ height: number; top: number } | null>(null);
  useEffect(() => { setVisibleCount(PAGE); pendingPrepend.current = null; }, [conversationId]);
  const editingId = useAppStore(st => st.editingMessageId);
  const approvals = useAppStore(st => st.approvals.filter(a => a.tabId === st.activeTabId).length);
  const ctl = chatControllerFor(store);

  const toBottom = useCallback(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
    following.current = true;
    setAway(false);
    setArrived(0);
  }, []);

  const loadEarlier = () => {
    if (visibleCount >= messages.length) return;
    const el = ref.current;
    if (el) pendingPrepend.current = { height: el.scrollHeight, top: el.scrollTop };
    setVisibleCount(n => Math.min(messages.length, n + PAGE));
  };
  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    if (el.scrollTop < 80 && messages.length > visibleCount) loadEarlier();
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR;
    // Only a recent reader action may detach following; programmatic growth keeps following
    // and scrolling back to the bottom re-attaches it (UI-3).
    if (near) {
      following.current = true;
      setAway(false);
      setArrived(0);
    } else if (Date.now() - lastUserAction.current < 300) {
      following.current = false;
      setAway(true);
    }
  };
  const markReaderAction = () => { lastUserAction.current = Date.now(); };
  useLayoutEffect(() => {
    const p = pendingPrepend.current;
    const el = ref.current;
    if (!p || !el) return;
    pendingPrepend.current = null;
    el.scrollTop = p.top + (el.scrollHeight - p.height);
  }, [visibleCount]);
  // Height changes from images, code highlighting or late layout must not leave the newest
  // message out of view while following (UI-3).
  useEffect(() => {
    const inner = innerRef.current;
    const el = ref.current;
    if (!inner || !el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (following.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [conversationId]);

  // New thread or a freshly sent turn pins to the bottom.
  useEffect(() => { toBottom(); }, [conversationId, toBottom]);
  // Count assistant messages that arrived while the reader was scrolled away.
  useEffect(() => {
    const prev = prevCount.current;
    if (prev.conversationId !== conversationId) {
      prevCount.current = { conversationId, count: messages.length };
      setArrived(0);
      return;
    }
    const delta = messages.length - prev.count;
    prevCount.current = { conversationId, count: messages.length };
    if (delta > 0 && !following.current) setArrived(n => n + delta);
    else if (delta < 0) setArrived(n => Math.max(0, n + delta));
  }, [conversationId, messages.length]);
  const last = messages[messages.length - 1];
  const lastLen = last ? last.blocks.reduce((n, b) => n + ('content' in b ? b.content.length : 0), 0) : 0;
  useLayoutEffect(() => {
    if (following.current) {
      const el = ref.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, lastLen, last?.status, busy]);
  useEffect(() => { if (busy) toBottom(); }, [busy, stream.messageId, toBottom]);

  const retry = useCallback((id: string) => { if (tabId) void ctl.regenerate(tabId, id); }, [ctl, tabId]);
  const cont = useCallback((id: string) => tabId && ctl.continueReply(tabId, id), [ctl, tabId]);
  const rewind = useCallback((id: string) => { if (tabId) void ctl.rewind(tabId, id); }, [ctl, tabId]);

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
      <div
        ref={ref}
        className={s.list}
        onScroll={onScroll}
        onWheel={markReaderAction}
        onTouchStart={markReaderAction}
        onPointerDown={markReaderAction}
        onKeyDown={markReaderAction}
        role="log" aria-live="off" aria-label="Conversation" aria-busy={busy} tabIndex={-1} data-testid="message-list"
      >
        <div className={s.inner} ref={innerRef}>
          {messages.slice(Math.max(0, messages.length - visibleCount)).map((m, j, shown) => {
            const i = messages.length - shown.length + j;
            return (
              <ErrorBoundary key={m.id} label="message" fallback={<PlainMessage message={m} />}>
                <MessageItem message={m} streaming={busy && stream.messageId === m.id}
                  live={i >= messages.length - 2} onRetry={retry} onContinue={cont}
                  canRewind={i < messages.length - 1} onRewind={rewind}
                  editing={editingId === m.id} canEdit={!busy} onEdit={edit} onSaveEdit={saveEdit} onCancelEdit={cancelEdit} onVariant={pick} busy={busy} />
              </ErrorBoundary>
            );
          })}
        </div>
      </div>
      <VisuallyHidden><span role="status" aria-live="polite" data-testid="chat-status">{announce}</span></VisuallyHidden>
      <AnimatePresence initial={false}>
        {away && (
          <m.button
            type="button"
            className={s.latest}
            onClick={toBottom}
            aria-label={arrived > 0 ? `Jump to latest (${arrived} new ${arrived === 1 ? 'message' : 'messages'})` : 'Jump to latest'}
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
          >
            <Icon name="arrow-down" size={12} />
            <span className={s.latestLabel}>Jump to latest</span>
            {arrived > 0 && (
              <span className={s.latestCount}>
                <span className={s.latestDot} aria-hidden="true" />
                {arrived}
              </span>
            )}
          </m.button>
        )}
      </AnimatePresence>
    </div>
  );
}
