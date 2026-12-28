import type { AppStore } from '../store/createAppStore';
import { useMainView } from '../components/settings/viewStore';
import { initialVoiceState, useVoiceStore } from './voiceStore';

/**
 * Tiny entry-safe facade over the voice runtime. The session code (commands, channel handling,
 * audio analysis) is loaded on demand so the initial bundle only carries the stage store.
 */
type Runtime = typeof import('./voiceRuntime');

let runtimePromise: Promise<Runtime> | null = null;
const runtime = (): Promise<Runtime> => (runtimePromise ??= import('./voiceRuntime'));

export function openVoiceStage(store: AppStore): void {
  const current = useVoiceStore.getState();
  useVoiceStore.setState({ open: true, minimized: store.getState().settings.voice.startMinimized, typing: false, dictating: false, ownerTabId: null });
  if (!current.sessionId && current.status !== 'starting') {
    void runtime().then(
      rt => rt.startVoiceSession(store),
      () => useVoiceStore.setState({ status: 'error', error: 'Could not load the voice runtime.' }),
    );
    return;
  }
  if (current.sessionId) {
    const promoteWithPushToTalk = current.dictating && current.status === 'live' && store.getState().settings.voice.pushToTalk;
    void runtime().then(
      rt => {
        rt.openVoiceStage(store);
        // CODE-32: push-to-talk applies now that the dictation became the full voice window.
        if (promoteWithPushToTalk) void rt.setVoiceMuted(store, true);
      },
      () => {},
    );
  }
}

export function closeVoiceStage(): void {
  const id = useVoiceStore.getState().sessionId;
  useVoiceStore.setState({ ...initialVoiceState });
  if (runtimePromise) void runtime().then(rt => rt.closeVoiceStage(undefined, id), () => {});
}

export function toggleVoiceStage(store: AppStore): void {
  const state = useVoiceStore.getState();
  if (state.open && state.typing) resumeVoice(store);
  else if (state.open) closeVoiceStage();
  else openVoiceStage(store);
}

/** Leave voice for the text composer: keep the session open but mute the microphone. */
export function typeInstead(store: AppStore): void {
  if (!useVoiceStore.getState().open) return;
  useVoiceStore.setState({ typing: true, minimized: false });
  void runtime().then(rt => rt.muteForTyping(store), () => {});
}

/** Return from the text composer to the voice panel: unmute/resume listening if live. */
export function resumeVoice(store: AppStore): void {
  const wasTyping = useVoiceStore.getState().typing;
  useVoiceStore.setState({ typing: false, minimized: false });
  if (wasTyping) void runtime().then(rt => rt.resumeAfterTyping(store), () => {});
}

/** Expand the title-bar pill: switch to Chat when off-chat, reopen the panel and resume if paused. */
export function expandVoice(store: AppStore): void {
  const wasTyping = useVoiceStore.getState().typing;
  if (useMainView.getState().view !== 'chat') useMainView.getState().setView('chat');
  useVoiceStore.setState({ minimized: false, typing: false });
  if (wasTyping) void runtime().then(rt => rt.resumeAfterTyping(store), () => {});
}

/** Composer dictation: starts the same local voice session in insert-only mode; click again to stop. */
export function toggleDictation(store: AppStore): void {
  const current = useVoiceStore.getState();
  const tabId = store.getState().activeTabId;
  if (current.dictating && current.ownerTabId === tabId) {
    // CODE-10: stop with `finish` so the unfinished phrase still reaches the draft.
    void runtime().then(
      rt => rt.finishVoiceSession(),
      () => closeVoiceStage(),
    );
    return;
  }
  useVoiceStore.setState({ open: false, minimized: false, dictating: true, ownerTabId: tabId, error: null });
  void runtime().then(
    rt => rt.openDictation(store),
    () => useVoiceStore.setState({ status: 'error', dictating: false, ownerTabId: null, error: 'Could not load the voice runtime.' }),
  );
}
