import { forwardRef, lazy, Suspense, useEffect, useState } from 'react';
import { BRAND } from '../../design/brand';
import { Kbd } from '../../primitives/Kbd';
import { Wordmark } from '../brand/Wordmark';
import { useMainView } from '../settings/viewStore';
import { MessageList } from '../chat/MessageList';
import { PromptCapsule } from '../chat/PromptCapsule';
import { ActivityTray } from '../chat/ActivityTray';
import { ChatHeader } from '../chat/ChatHeader';
import { SetupNotice } from '../chat/SetupNotice';
import { activeConversationId, messagesOf } from '../../store/slices/chat';
import { useAppStore } from '../../store/StoreProvider';
import s from './Shell.module.css';
import dock from '../chat/Composer.module.css';

const ModelsView = lazy(() => import('../models/ModelsView').then(m => ({ default: m.ModelsView })));
const SettingsView = lazy(() => import('../settings/SettingsView').then(m => ({ default: m.SettingsView })));

/** Center stage: chat header, transcript (or the empty hero), first-run notice and composer. */
export const ChatStage = forwardRef<HTMLElement>(function ChatStage(_, ref) {
  const title = useAppStore(st => {
    const cid = activeConversationId(st);
    return st.convMeta[cid ?? '']?.title && messagesOf(st, cid).length ? st.convMeta[cid!]!.title : (st.tabs.find(t => t.id === st.activeTabId)?.title ?? BRAND.name);
  });
  const hasMessages = useAppStore(st => messagesOf(st, activeConversationId(st)).length > 0);
  const view = useMainView(v => v.view);
  // The hero fades down into the transcript instead of vanishing between frames.
  const [heroMounted, setHeroMounted] = useState(!hasMessages);
  useEffect(() => {
    if (!hasMessages) { setHeroMounted(true); return; }
    const reduce = document.documentElement.dataset.motion === 'reduce';
    if (reduce) { setHeroMounted(false); return; }
    const t = setTimeout(() => setHeroMounted(false), 260);
    return () => clearTimeout(t);
  }, [hasMessages]);

  if (view !== 'chat') {
    return (
      <main ref={ref} className={s.center} aria-label={view === 'models' ? 'Models' : 'Settings'} id="chat-main" tabIndex={-1}>
        {view === 'models' ? <Suspense fallback={null}><ModelsView /></Suspense> : <Suspense fallback={null}><SettingsView /></Suspense>}
      </main>
    );
  }
  return (
    <main ref={ref} className={s.center} aria-label="Chat" id="chat-main" tabIndex={-1} data-has-messages={hasMessages ? '' : undefined}>
      <div className={s.chatHead}>
        <ChatHeader title={title} />
      </div>
      {hasMessages && (
        <div className={s.transcript}>
          <MessageList />
        </div>
      )}
      {!hasMessages && heroMounted && (
        <div className={[s.stage, hasMessages ? s.stageLeave : ''].filter(Boolean).join(' ')} aria-hidden={hasMessages ? 'true' : undefined}>
          <Wordmark height={36} className={s.hero} label={BRAND.wordmark} />
          <p className={s.heroText}>A local-first workspace. Open a project, then ask Slate to read, edit and run it, with every change reviewable.</p>
          <div className={s.heroKeys}>
            <span className={s.heroKey}><Kbd combo="Mod+K" /> Commands</span>
            <span className={s.heroKey}><Kbd combo="Mod+B" /> Threads</span>
            <span className={s.heroKey}><Kbd combo="Mod+I" /> Inspector</span>
            <span className={s.heroKey}><Kbd combo="Mod+J" /> Terminal</span>
          </div>
        </div>
      )}
      <SetupDock />
    </main>
  );
});

/** Notice + composer share one bottom dock so the notice sits above the capsule. */
function SetupDock() {
  return (
    <div className={dock.dock}>
      <SetupNotice />
      <ActivityTray />
      <PromptCapsule />
    </div>
  );
}
