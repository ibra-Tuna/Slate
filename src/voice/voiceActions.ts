import type { AppStore } from '../store/createAppStore';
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
  useVoiceStore.setState({ open: true, minimized: store.getState().settings.voice.startMinimized, dictating: false, ownerTabId: null });
  if (!current.sessionId && current.status !== 'starting') {
    void runtime().then(
      rt => rt.startVoiceSession(store),
      () => useVoiceStore.setState({ status: 'error', error: 'Could not load the voice runtime.' }),
    );
  }
}

export function closeVoiceStage(): void {
  const id = useVoiceStore.getState().sessionId;
  useVoiceStore.setState({ ...initialVoiceState });
  if (runtimePromise) void runtime().then(rt => rt.closeVoiceStage(undefined, id), () => {});
}

export function toggleVoiceStage(store: AppStore): void {
  if (useVoiceStore.getState().open) closeVoiceStage();
  else openVoiceStage(store);
}

/** Composer dictation: starts the same local voice session in insert-only mode; click again to stop. */
export function toggleDictation(store: AppStore): void {
  const current = useVoiceStore.getState();
  const tabId = store.getState().activeTabId;
  if (current.dictating && current.ownerTabId === tabId) return closeVoiceStage();
  useVoiceStore.setState({ open: false, minimized: false, dictating: true, ownerTabId: tabId, error: null });
  void runtime().then(
    rt => rt.openDictation(store),
    () => useVoiceStore.setState({ status: 'error', dictating: false, ownerTabId: null, error: 'Could not load the voice runtime.' }),
  );
}
