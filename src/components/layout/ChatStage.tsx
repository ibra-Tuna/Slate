import { forwardRef, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { m } from 'motion/react';
import { BRAND } from '../../design/brand';
import { lazyPreload } from '../../lib/lazyPreload';
import { openProjectFolder } from '../../lib/projectActions';
import { commands } from '../../shared/bindings';
import { Button } from '../../primitives/Button';
import { SlateMotionMark } from '../brand/SlateMotionMark';
import { useMainView } from '../settings/viewStore';
import { MessageList } from '../chat/MessageList';
import { PromptCapsule } from '../chat/PromptCapsule';
import { ActivityTray } from '../chat/ActivityTray';
import { ChatHeader } from '../chat/ChatHeader';
import { SetupNotice } from '../chat/SetupNotice';
import { WorkspaceStrip } from './WorkspaceStrip';
import { activeConversationId, messagesOf } from '../../store/slices/chat';
import { panelMode } from '../../store/slices/layout';
import { isBusy, streamOf } from '../../store/slices/stream';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import s from './Shell.module.css';
import dock from '../chat/Composer.module.css';

const ModelsViewLazy = lazyPreload(() => import('../models/ModelsView').then(m => ({ default: m.ModelsView })));
const SettingsViewLazy = lazyPreload(() => import('../settings/SettingsView').then(m => ({ default: m.SettingsView })));
const ModelsView = ModelsViewLazy.Component;
const SettingsView = SettingsViewLazy.Component;
export const preloadModelsView = ModelsViewLazy.preload;
export const preloadSettingsView = SettingsViewLazy.preload;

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
      <m.main ref={ref} className={s.center} aria-label={view === 'models' ? 'Models' : 'Settings'} id="chat-main" tabIndex={-1} animate={stageAnimate} inert={overlayCovering || undefined}>
        {view === 'models' ? <Suspense fallback={null}><ModelsView /></Suspense> : <Suspense fallback={null}><SettingsView /></Suspense>}
      </m.main>
    );
  }
  return (
    <m.main ref={ref} className={s.center} aria-label="Chat" id="chat-main" tabIndex={-1} data-has-messages={hasMessages ? '' : undefined} data-empty={hasMessages ? undefined : ''} animate={stageAnimate} inert={overlayCovering || undefined}>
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
          <div className={dock.emptyIntro}>
            <h1 className="sr-only">What are you building?</h1>
            <SlateMotionMark className={dock.emptyHeroMark} isStreamingPulse={streaming} label={BRAND.wordmark} />
          </div>
        </div>
      )}
      <SetupDock empty={!hasMessages} showFolderActions={!hasMessages && heroMounted} />
    </m.main>
  );
});

/** Notice + composer share one bottom dock so the notice sits above the capsule. */
function SetupDock({ empty, showFolderActions }: { empty: boolean; showFolderActions: boolean }) {
  const store = useAppStoreApi();
  const hasRoot = useAppStore(st => !!st.tabs.find(t => t.id === st.activeTabId)?.workspaceRoot);
  const openFolder = async () => {
    try { return await openProjectFolder(store); }
    catch (e) {
      store.getState().pushToast({ message: e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not open that folder', tone: 'danger' });
      return null;
    }
  };
  const openUserFolder = async () => {
    try {
      const home = await commands.homeFolder();
      return await openProjectFolder(store, home);
    } catch (e) {
      store.getState().pushToast({ message: e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not open your user folder', tone: 'danger' });
      return null;
    }
  };
  return (
    <div className={dock.dock} data-empty={empty ? '' : undefined}>
      <SetupNotice />
      <ActivityTray />
      <PromptCapsule />
      <WorkspaceStrip />
      {showFolderActions && !hasRoot && (
        <div className={dock.folderActions} role="group" aria-label="Project folder">
          <Button variant="primary" icon="folder" onClick={() => void openFolder()}>Open a project folder</Button>
          <Button variant="ghost" icon="folder" onClick={() => void openUserFolder()}>Use my user folder</Button>
        </div>
      )}
    </div>
  );
}
