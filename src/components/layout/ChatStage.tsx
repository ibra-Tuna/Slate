import { forwardRef, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BRAND } from '../../design/brand';
import { Icon, type IconName } from '../../design/icons/Icon';
import { lazyPreload } from '../../lib/lazyPreload';
import { Wordmark } from '../brand/Wordmark';
import { useMainView } from '../settings/viewStore';
import { MessageList } from '../chat/MessageList';
import { PromptCapsule } from '../chat/PromptCapsule';
import { ActivityTray } from '../chat/ActivityTray';
import { ChatHeader } from '../chat/ChatHeader';
import { SetupNotice } from '../chat/SetupNotice';
import { activeConversationId, messagesOf } from '../../store/slices/chat';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import s from './Shell.module.css';
import dock from '../chat/Composer.module.css';

const ModelsViewLazy = lazyPreload(() => import('../models/ModelsView').then(m => ({ default: m.ModelsView })));
const SettingsViewLazy = lazyPreload(() => import('../settings/SettingsView').then(m => ({ default: m.SettingsView })));
const ModelsView = ModelsViewLazy.Component;
const SettingsView = SettingsViewLazy.Component;
export const preloadModelsView = ModelsViewLazy.preload;
export const preloadSettingsView = SettingsViewLazy.preload;

const SUGGESTIONS: { icon: IconName; title: string; hint: string; prompt: string }[] = [
  { icon: 'search', title: 'Audit this repo', hint: 'Map entry points, dead files and risky imports.', prompt: 'Audit this repository: map the entry points, dead files and risky imports.' },
  { icon: 'sliders', title: 'Refactor a component', hint: 'Collapse duplicate styles into the token scale.', prompt: 'Refactor the component styles to use the design token scale and show me the diff before writing.' },
  { icon: 'alert', title: 'Debug a failing test', hint: 'Reproduce, isolate, and patch the failing case.', prompt: 'Debug the failing test: reproduce it, isolate the cause, and propose a patch.' },
];

/** Center stage: chat header, transcript (or the empty hero), first-run notice and composer. */
export const ChatStage = forwardRef<HTMLElement>(function ChatStage(_, ref) {
  const store = useAppStoreApi();
  const tabId = useAppStore(st => st.activeTabId);
  const title = useAppStore(st => {
    const cid = activeConversationId(st);
    return st.convMeta[cid ?? '']?.title && messagesOf(st, cid).length ? st.convMeta[cid!]!.title : (st.tabs.find(t => t.id === st.activeTabId)?.title ?? BRAND.name);
  });
  const hasMessages = useAppStore(st => messagesOf(st, activeConversationId(st)).length > 0);
  const view = useMainView(v => v.view);
  const dockRef = useRef<HTMLDivElement>(null);
  const emptyRect = useRef<DOMRect | null>(null);
  const wasEmpty = useRef(!hasMessages);
  // The hero fades down into the transcript instead of vanishing between frames.
  const [heroMounted, setHeroMounted] = useState(!hasMessages);
  useEffect(() => {
    if (!hasMessages) { setHeroMounted(true); return; }
    const reduce = document.documentElement.dataset.motion === 'reduce';
    if (reduce) { setHeroMounted(false); return; }
    const t = setTimeout(() => setHeroMounted(false), 320);
    return () => clearTimeout(t);
  }, [hasMessages]);

  // Tab and view changes cross-fade the stage. Web Animations keeps it deterministic and
  // does not remount the transcript (scroll position survives a tab switch).
  const activeTabId = useAppStore(st => st.activeTabId);
  const stageKey = useRef('');
  useLayoutEffect(() => {
    const key = view === 'chat' ? `tab:${activeTabId ?? ''}` : `view:${view}`;
    const prev = stageKey.current;
    stageKey.current = key;
    if (!prev || prev === key) return;
    if (document.documentElement.dataset.motion !== 'full') return;
    document.getElementById('chat-main')?.animate(
      [{ opacity: 0.35, transform: 'translateY(6px) scale(.997)' }, { opacity: 1, transform: 'none' }],
      { duration: 220, easing: 'cubic-bezier(.16, 1, .3, 1)' },
    );
  }, [view, activeTabId]);

  // FLIP the composer capsule itself: the empty-state dock and the bottom dock have
  // different padding, so morphing the dock would jump the capsule by that delta.
  useLayoutEffect(() => {
    const dockEl = dockRef.current;
    const el = dockEl?.querySelector<HTMLElement>('[data-testid="capsule"]');
    if (!el) return;
    if (!hasMessages) {
      emptyRect.current = el.getBoundingClientRect();
      wasEmpty.current = true;
      return;
    }
    if (!wasEmpty.current) return;
    wasEmpty.current = false;
    const before = emptyRect.current;
    emptyRect.current = null;
    if (!before || document.documentElement.dataset.motion === 'reduce') return;
    const after = el.getBoundingClientRect();
    const dx = before.left - after.left;
    const dy = before.top - after.top;
    if (!dx && !dy) return;
    // Web Animations gives a deterministic FLIP without inline transition warm-up races.
    el.animate(
      [{ transform: `translate3d(${dx}px, ${dy}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
      { duration: 320, easing: 'cubic-bezier(.16, 1, .3, 1)' },
    );
  }, [hasMessages, heroMounted]);

  if (view !== 'chat') {
    return (
      <main ref={ref} className={s.center} aria-label={view === 'models' ? 'Models' : 'Settings'} id="chat-main" tabIndex={-1}>
        {view === 'models' ? <Suspense fallback={null}><ModelsView /></Suspense> : <Suspense fallback={null}><SettingsView /></Suspense>}
      </main>
    );
  }
  return (
    <main ref={ref} className={s.center} aria-label="Chat" id="chat-main" tabIndex={-1} data-has-messages={hasMessages ? '' : undefined} data-empty={hasMessages ? undefined : ''}>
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
            <Wordmark height={44} animated blinkDot className={dock.emptyMark} label={BRAND.wordmark} />
            <h1 className={dock.emptyTitle}>What are you building?</h1>
            <p className={dock.emptyHint}>Ask Slate to explain, edit or test your project.</p>
          </div>
          <div className={dock.suggestions} role="group" aria-label="Suggested prompts">
            {SUGGESTIONS.map(item => (
              <button
                key={item.title}
                type="button"
                className={dock.suggestion}
                onClick={() => {
                  if (!tabId) return;
                  store.getState().setDraft(tabId, item.prompt);
                  requestAnimationFrame(() => document.getElementById('composer-input')?.focus());
                }}
              >
                <span className={dock.suggestionIcon} aria-hidden="true"><Icon name={item.icon} size={16} /></span>
                <span className={dock.suggestionTitle}>{item.title}</span>
                <span className={dock.suggestionHint}>{item.hint}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <SetupDock ref={dockRef} empty={!hasMessages} />
    </main>
  );
});

/** Notice + composer share one bottom dock so the notice sits above the capsule. */
const SetupDock = forwardRef<HTMLDivElement, { empty: boolean }>(function SetupDock({ empty }, ref) {
  return (
    <div ref={ref} className={dock.dock} data-empty={empty ? '' : undefined}>
      <SetupNotice />
      <ActivityTray />
      <PromptCapsule />
    </div>
  );
});
