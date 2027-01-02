import type { AppStore } from '../store/createAppStore';
import { useMainView } from '../components/settings/viewStore';
import { activeConversationId } from '../store/slices/chat';
import { initialVoiceState, useVoiceStore, voiceOwnsContext } from './voiceStore';

/**
 * Tiny entry-safe facade over the voice runtime. The session code (commands, channel handling,
 * audio analysis) is loaded on demand so the initial bundle only carries the stage store.
 */
type Runtime = typeof import('./voiceRuntime');

let runtimePromise: Promise<Runtime> | null = null;
const runtime = (): Promise<Runtime> => (runtimePromise ??= import('./voiceRuntime'));

export function openVoiceStage(store: AppStore): void {
  const current = useVoiceStore.getState();
  const st = store.getState();
  const hasLive = !!current.sessionId || current.status === 'starting';
  const savedOwnerValid = !!current.ownerTabId && st.tabs.some(t => t.id === current.ownerTabId);
  // A live full-voice session keeps its owner: opening the stage must never silently retarget it
  // to whichever tab is active (ownership only moves through the explicit Move here action).
  const ownerTabId = hasLive && savedOwnerValid
    ? current.ownerTabId
    : (st.activeTabId ?? null);
  const ownerConversationId = hasLive && savedOwnerValid && current.ownerTabId === ownerTabId
    ? (current.dictating ? null : current.ownerConversationId)
    : (ownerTabId ? activeConversationId(st, ownerTabId) ?? null : null);
  useVoiceStore.setState({
    open: true,
    minimized: store.getState().settings.voice.startMinimized,
    typing: false,
    dictating: false,
    ownerTabId,
    ownerConversationId,
  });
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

/** Switches to the voice session's owning tab/conversation and shows its panel. */
function returnToOwner(store: AppStore): void {
  const voice = useVoiceStore.getState();
  const st = store.getState();
  if (voice.ownerTabId && st.tabs.some(t => t.id === voice.ownerTabId)) {
    if (st.activeTabId !== voice.ownerTabId) st.setActiveTab(voice.ownerTabId);
    if (voice.ownerConversationId) {
      const fresh = store.getState();
      const tab = fresh.tabs.find(t => t.id === voice.ownerTabId);
      if (tab && tab.activeConversationId !== voice.ownerConversationId) {
        void fresh.openConversation(voice.ownerTabId, voice.ownerConversationId);
      }
    }
  }
}

export function toggleVoiceStage(store: AppStore): void {
  const state = useVoiceStore.getState();
  const st = store.getState();
  const ownerHere = voiceOwnsContext(state, st.activeTabId, activeConversationId(st, st.activeTabId));
  if (state.open && !ownerHere) {
    // Ctrl+M / the composer button on another chat returns to the live voice chat instead of
    // ending the session or unmuting a hidden microphone from an unrelated tab.
    expandVoice(store);
    return;
  }
  if (state.open && state.typing) resumeVoice(store);
  else if (state.open && state.minimized) expandVoice(store);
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
  const voice = useVoiceStore.getState();
  const st = store.getState();
  const ownerHere = voiceOwnsContext(voice, st.activeTabId, activeConversationId(st, st.activeTabId));
  if (!ownerHere) {
    // "Use voice" on another chat returns to the owner before resuming the hidden microphone.
    expandVoice(store);
    return;
  }
  const wasTyping = voice.typing;
  useVoiceStore.setState({ typing: false, minimized: false });
  if (wasTyping) void runtime().then(rt => rt.resumeAfterTyping(store), () => {});
}

/** Expand the title-bar pill: return to the owner chat, reopen the panel and resume if paused. */
export function expandVoice(store: AppStore): void {
  const wasTyping = useVoiceStore.getState().typing;
  returnToOwner(store);
  if (useMainView.getState().view !== 'chat') useMainView.getState().setView('chat');
  useVoiceStore.setState({ minimized: false, typing: false });
  if (wasTyping) void runtime().then(rt => rt.resumeAfterTyping(store), () => {});
}

/** Explicitly move the live voice session to the chat currently on screen. */
export function moveVoiceHere(store: AppStore): void {
  void runtime().then(rt => rt.moveVoiceOwner(store), () => {});
}

/** Finish dictation (flushing the unfinished phrase into its draft) before sending a message. */
export function finishDictation(): Promise<void> {
  return runtime().then(rt => rt.finishVoiceSession(), () => {});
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
  if (current.dictating && tabId) {
    // Moving dictation flushes the unfinished phrase into the old tab's draft first.
    void runtime().then(
      rt => rt.moveDictation(store, tabId),
      () => useVoiceStore.setState({ status: 'error', dictating: false, ownerTabId: null, error: 'Could not load the voice runtime.' }),
    );
    return;
  }
  useVoiceStore.setState({ open: false, minimized: false, dictating: true, ownerTabId: tabId, ownerConversationId: null, error: null });
  void runtime().then(
    rt => rt.openDictation(store),
    () => useVoiceStore.setState({ status: 'error', dictating: false, ownerTabId: null, error: 'Could not load the voice runtime.' }),
  );
}
