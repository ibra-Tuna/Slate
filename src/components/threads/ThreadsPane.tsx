import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { AnimatePresence, m } from 'motion/react';
import { useShallow } from 'zustand/react/shallow';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { fuzzyScore } from '../../lib/fuzzy';
import { displayTitle, singleLineTitle } from '../../lib/sessionTitle';
import { ContextMenu } from '../../primitives/ContextMenu';
import { IconButton } from '../../primitives/IconButton';
import { sep, type MenuEntry } from '../../primitives/menuItems';
import type { ConversationSummary } from '../../shared/bindings';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { activeConversationId } from '../../store/slices/chat';
import { chatControllerFor } from '../../chat/chatController';
import { EmptyState } from '../layout/EmptyState';
import { deleteConversationWithConfirm } from './threadActions';
import { relativeTime, threadStatusOf, type ThreadStatus } from './threadStatus';
import s from './ThreadsPane.module.css';

function StatusGlyph({ status }: { status: ThreadStatus }) {
  switch (status.kind) {
    case 'running': return <AnimatedIcon key="running" name="status-running" size={16} />;
    case 'approval': return <AnimatedIcon key="approval" name="status-approval" size={16} className="si-tone-warn" />;
    case 'failed': return <AnimatedIcon key="failed" name="status-failed" size={16} className="si-tone-danger" play={1} />;
    case 'done': return <AnimatedIcon key="done" name="status-done" size={16} className="si-tone-ok" play={1} />;
    default: return <Icon name="chat" size={16} animate />;
  }
}

function ThreadCard({ c, active, pinned }: { c: ConversationSummary; active: boolean; pinned: boolean }) {
  const store = useAppStoreApi();
  const status = useAppStore(useShallow(st => threadStatusOf(st, c)));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const title = singleLineTitle(c.title);
  const shownTitle = displayTitle(c.title);
  const open = () => {
    chatControllerFor(store).onConversationChange(c.tabId);
    store.getState().setActiveTab(c.tabId);
    store.getState().openConversation(c.tabId, c.id);
  };
  const label = pinned ? 'Unpin thread' : 'Pin thread';
  const items: MenuEntry[] = [
    { id: 'thread.open', label: 'Open', icon: 'chat', onSelect: open },
    { id: 'thread.pin', label, icon: 'pin', onSelect: () => store.getState().setPinned(c.id, !pinned) },
    sep('thread.sep'),
    { id: 'thread.delete', label: 'Delete session', icon: 'trash', onSelect: () => void deleteConversationWithConfirm(store, c.id, title) },
  ];
  return (
    <ContextMenu items={items}>
      <li className={s.card} data-active={active ? '' : undefined} data-status={status.kind} data-context-menu="">
        <button type="button" className={s.main} aria-current={active ? 'true' : undefined} onClick={open} title={title}>
          <span className={s.glyph} aria-hidden="true"><StatusGlyph status={status} /></span>
          <span className={s.body}>
            <span className={s.title}>{shownTitle}</span>
            <span className={s.status}>{status.text}</span>
          </span>
          <span className={s.time}>{relativeTime(c.updatedAt, now)}</span>
        </button>
        <button
          type="button"
          className={s.pin}
          aria-label={`${label}: ${title}`}
          aria-pressed={pinned}
          onClick={() => store.getState().setPinned(c.id, !pinned)}
        >
          <AnimatedIcon name="pin-toggle" size={14} state={pinned ? 'on' : 'off'} />
        </button>
      </li>
    </ContextMenu>
  );
}

/** Threads pane (reference UI): header with filter + new, thread cards with derived run status, PINNED section. */
export function ThreadsPane() {
  const { conversations, activeId } = useAppStore(useShallow(st => ({ conversations: st.conversations, activeId: activeConversationId(st) })));
  const store = useAppStoreApi();
  const newSession = () => {
    const st = store.getState();
    if (!st.activeTabId) return;
    chatControllerFor(store).onConversationChange(st.activeTabId);
    st.newConversation(st.activeTabId);
  };
  const [filtering, setFiltering] = useState(false);
  const [q, setQ] = useState('');
  const [recentRef] = useAutoAnimate<HTMLUListElement>({ duration: 150, easing: 'ease-out' });
  const [pinnedRef] = useAutoAnimate<HTMLUListElement>({ duration: 150, easing: 'ease-out' });
  const scrollRef = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ top: false, bottom: false });

  const updateFade = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const overflow = el.scrollHeight > el.clientHeight + 1;
    const top = overflow && el.scrollTop > 1;
    const bottom = overflow && el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setFade(prev => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
  }, []);

  useLayoutEffect(() => {
    updateFade();
    const el = scrollRef.current;
    if (!el) return;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateFade) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [updateFade]);

  const { recent, pinned } = useMemo(() => {
    const needle = q.trim();
    const score = (c: ConversationSummary) => needle
      ? Math.max(fuzzyScore(needle, c.title) ?? -1, fuzzyScore(needle, c.preview) ?? -1)
      : 0;
    const list = conversations
      .filter(c => !needle || score(c) >= 0)
      .slice()
      .sort((a, b) => (needle ? score(b) - score(a) : 0) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return { recent: list.filter(c => !c.pinned), pinned: list.filter(c => c.pinned) };
  }, [conversations, q]);

  // Content height changes (filter, pin, new thread) can start/stop overflow without a resize.
  useLayoutEffect(() => { updateFade(); }, [updateFade, recent.length, pinned.length, q, filtering]);

  return (
    <>
      <div className={s.head}>
        <h2 className={s.heading}>Threads</h2>
        <IconButton icon="filter" iconSize={14} size="sm" variant="outline" label="Filter threads" pressed={filtering} className={s.headBtn}
          onClick={() => { setFiltering(v => !v); if (filtering) setQ(''); }} />
        <IconButton icon="plus" iconSize={14} size="sm" variant="outline" label="New session" className={s.headBtn}
          onClick={newSession} />
      </div>
      <AnimatePresence initial={false}>
        {filtering && (
          <m.label
            className={s.filter}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98 }}
          >
            <Icon name="search" size={13} />
            <input className={s.filterInput} value={q} onChange={e => setQ(e.target.value)} placeholder="Filter threads…" aria-label="Search threads" autoFocus />
          </m.label>
        )}
      </AnimatePresence>
      <div
        ref={scrollRef}
        className={s.scroll}
        data-testid="threads-scroll"
        data-fade-top={fade.top ? '' : undefined}
        data-fade-bottom={fade.bottom ? '' : undefined}
        onScroll={updateFade}
      >
        {conversations.length === 0 ? (
          <EmptyState glyph="empty-chat" title="No threads yet" hint="Conversations you start appear here." />
        ) : recent.length + pinned.length === 0 ? (
          <EmptyState glyph="no-results" title="No matching threads" hint="Try a different filter." />
        ) : (
          <>
            {recent.length > 0 && <ul ref={recentRef} className={s.list} aria-label="Threads">{recent.map(c => <ThreadCard key={c.id} c={c} pinned={false} active={c.id === activeId} />)}</ul>}
            {pinned.length > 0 && (
              <>
                <div className={s.label}><span>Pinned</span><Icon name="pin" size={13} className={s.labelIcon} /></div>
                <ul ref={pinnedRef} className={s.list} aria-label="Pinned threads">{pinned.map(c => <ThreadCard key={c.id} c={c} pinned active={c.id === activeId} />)}</ul>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
