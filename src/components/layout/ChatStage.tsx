import { forwardRef, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { m } from 'motion/react';
import { BRAND } from '../../design/brand';
import { lazyPreload } from '../../lib/lazyPreload';
import { SlateMotionMark } from '../brand/SlateMotionMark';
import { useMainView } from '../settings/viewStore';
import { MessageList } from '../chat/MessageList';
import { PromptCapsule, preloadVoicePanel } from '../chat/PromptCapsule';
import { activeConversationId, messagesOf } from '../../store/slices/chat';
import { panelMode } from '../../store/slices/layout';
import { isBusy, streamOf } from '../../store/slices/stream';
import { useAppStore } from '../../store/StoreProvider';
import s from './Shell.module.css';
import dock from '../chat/Composer.module.css';

const SettingsViewLazy = lazyPreload(() => import('../settings/SettingsView').then(m => ({ default: m.SettingsView })));
const SettingsView = SettingsViewLazy.Component;
export const preloadSettingsView = SettingsViewLazy.preload;
const CompactionBannerLazy = lazyPreload(() => import('../chat/CompactionBanner').then(m => ({ default: m.CompactionBanner })));
const CompactionBanner = CompactionBannerLazy.Component;
const SetupNoticeLazy = lazyPreload(() => import('../chat/SetupNotice').then(m => ({ default: m.SetupNotice })));
const SetupNotice = SetupNoticeLazy.Component;
export const preloadSetupNotice = SetupNoticeLazy.preload;
const WorkspaceStripLazy = lazyPreload(() => import('./WorkspaceStrip').then(m => ({ default: m.WorkspaceStrip })));
const WorkspaceStrip = WorkspaceStripLazy.Component;
export const preloadWorkspaceStrip = WorkspaceStripLazy.preload;
const ActivityTrayLazy = lazyPreload(() => import('../chat/ActivityTray').then(m => ({ default: m.ActivityTray })));
const ActivityTray = ActivityTrayLazy.Component;
export const preloadActivityTray = ActivityTrayLazy.preload;
const ChatHeaderLazy = lazyPreload(() => import('../chat/ChatHeader').then(m => ({ default: m.ChatHeader })));
const ChatHeader = ChatHeaderLazy.Component;
export const preloadChatHeader = ChatHeaderLazy.preload;
export { preloadVoicePanel };

/** Center stage: chat header, transcript (or the empty hero), first-run notice and composer. */
export const ChatStage = forwardRef<HTMLElement>(function ChatStage(_, ref) {
  const title = useAppStore(st => {
    const cid = activeConversationId(st);
    return st.convMeta[cid ?? '']?.title && messagesOf(st, cid).length ? st.convMeta[cid!]!.title : (st.tabs.find(t => t.id === st.activeTabId)?.title ?? BRAND.name);
  });
  const hasMessages = useAppStore(st => messagesOf(st, activeConversationId(st)).length > 0);
  const streaming = useAppStore(st => isBusy(streamOf(st, st.activeTabId)));
  const view = useMainView(v => v.view);
  const overlayCovering = useAppStore(st => panelMode(st) === 'overlay' && st.overlayPanel !== null);
  const [stageEnter, setStageEnter] = useState(false);
  // The hero fades down into the transcript instead of vanishing between frames.
  const [heroMounted, setHeroMounted] = useState(!hasMessages);
  useEffect(() => {
    if (!hasMessages) { setHeroMounted(true); return; }
    const reduce = document.documentElement.dataset.motion === 'reduce';
    if (reduce) { setHeroMounted(false); return; }
    const t = setTimeout(() => setHeroMounted(false), 320);
    return () => clearTimeout(t);
  }, [hasMessages]);

  // Tab and view changes cross-fade the stage through Motion's animate prop. The transcript
  // stays mounted so its scroll position survives a tab switch.
  const activeTabId = useAppStore(st => st.activeTabId);
  const stageKey = useRef('');
  useLayoutEffect(() => {
    const key = view === 'chat' ? `tab:${activeTabId ?? ''}` : `view:${view}`;
    const prev = stageKey.current;
    stageKey.current = key;
    if (!prev || prev === key) return;
    if (document.documentElement.dataset.motion !== 'full') return;
    setStageEnter(true);
    const timer = window.setTimeout(() => setStageEnter(false), 220);
    return () => window.clearTimeout(timer);
  }, [view, activeTabId]);
  const stageAnimate = stageEnter
    ? { opacity: [0.35, 1], y: [6, 0], scale: [0.997, 1] }
    : { opacity: 1, y: 0, scale: 1 };

  if (view !== 'chat') {
    return (
      <m.main ref={ref} className={s.center} aria-label="Settings" id="chat-main" tabIndex={-1} animate={stageAnimate} inert={overlayCovering || undefined}>
        <Suspense fallback={null}><SettingsView /></Suspense>
      </m.main>
    );
  }
  return (
    <m.main ref={ref} className={s.center} aria-label="Chat" id="chat-main" tabIndex={-1} data-has-messages={hasMessages ? '' : undefined} data-empty={hasMessages ? undefined : ''} animate={stageAnimate} inert={overlayCovering || undefined}>
      <div className={s.chatHead}>
        <Suspense fallback={null}><ChatHeader title={title} /></Suspense>
      </div>
      {hasMessages && (
        <div className={s.transcript}>
          <Suspense fallback={null}><CompactionBanner /></Suspense>
          <MessageList />
        </div>
      )}
      {!hasMessages && heroMounted && (
        <div className={[s.stage, hasMessages ? s.stageLeave : ''].filter(Boolean).join(' ')} aria-hidden={hasMessages ? 'true' : undefined}>
          <div className={dock.emptyIntro}>
            <h1 className="sr-only">What are you building?</h1>
            <SlateMotionMark className={dock.emptyHeroMark} isStreamingPulse={streaming} label={BRAND.wordmark} />
          </div>
        </div>
      )}
      <SetupDock empty={!hasMessages} />
    </m.main>
  );
});

/** Notice + composer share one bottom dock so the notice sits above the capsule. */
interface SetupDockProps { empty: boolean }
function SetupDock({ empty }: SetupDockProps) {
  return (
    <div className={dock.dock} data-empty={empty ? '' : undefined}>
      <Suspense fallback={null}><SetupNotice /></Suspense>
      <Suspense fallback={null}><ActivityTray /></Suspense>
      <PromptCapsule />
      <Suspense fallback={null}><WorkspaceStrip /></Suspense>
    </div>
  );
}
