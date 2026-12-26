import { createStore, type StoreApi } from 'zustand/vanilla';
import { subscribeWithSelector } from 'zustand/middleware';
import { createChatSlice } from './slices/chat';
import { createCloudSlice } from './slices/cloud';
import { createComposerSlice } from './slices/composer';
import { createLayoutSlice } from './slices/layout';
import { createModelsSlice } from './slices/models';
import { createApprovalsSlice } from './slices/approvals';
import { createStreamSlice } from './slices/stream';
import { createSettingsSlice } from './slices/settings';
import { createToastsSlice } from './slices/toasts';
import { createWorkspaceSlice } from './slices/workspace';
import { attachAttachmentUrlCleanup } from './attachmentUrlCleanup';
import type { AppState, StoreBackend } from './types';

export type AppStore = StoreApi<AppState> & {
  /** Side-effect seams the store was created with (persistence, conversation_save). */
  backend: StoreBackend;
  subscribe: StoreApi<AppState>['subscribe'] & {
    <U>(selector: (s: AppState) => U, listener: (next: U, prev: U) => void, opts?: { equalityFn?: (a: U, b: U) => boolean; fireImmediately?: boolean }): () => void;
  };
};

export interface CreateAppStoreOptions {
  /** Initial state overrides (tests). */
  state?: Partial<AppState>;
  backend?: StoreBackend;
}

/** Root store factory (§5.13): slices combined; never a module singleton, so tests stay isolated. */
export function createAppStore({ state, backend = {} }: CreateAppStoreOptions = {}): AppStore {
  const store = createStore<AppState>()(
    subscribeWithSelector((...a) => ({
      ...createWorkspaceSlice(...a),
      ...createSettingsSlice(backend)(...a),
      ...createLayoutSlice(...a),
      ...createToastsSlice(...a),
      ...createChatSlice(backend)(...a),
      ...createStreamSlice(...a),
      ...createComposerSlice(...a),
      ...createModelsSlice(...a),
      ...createCloudSlice(backend)(...a),
      ...createApprovalsSlice(...a),
    })),
  ) as AppStore;
  store.backend = backend;
  if (state) store.setState(state);
  // Conversation bodies of restored tabs are loaded lazily on selection; evict old LRU bodies
  // so switching through many restored tabs keeps only a few transcripts in memory.
  store.subscribe(s => s.activeTabId, tabId => {
    const st = store.getState();
    const tab = tabId ? st.tabs.find(t => t.id === tabId) : undefined;
    const cid = tab?.activeConversationId;
    if (tabId && cid && st.messages[cid] === undefined) {
      void Promise.resolve(st.openConversation(tabId, cid)).catch(() => {});
    }
  });
  attachAttachmentUrlCleanup(store);
  return store;
}

export type { AppState, StoreBackend };
