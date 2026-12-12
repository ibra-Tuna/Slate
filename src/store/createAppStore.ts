import { createStore, type StoreApi } from 'zustand/vanilla';
import { subscribeWithSelector } from 'zustand/middleware';
import { createLayoutSlice } from './slices/layout';
import { createSettingsSlice } from './slices/settings';
import { createToastsSlice } from './slices/toasts';
import { createWorkspaceSlice } from './slices/workspace';
import type { AppState, StoreBackend } from './types';

export type AppStore = StoreApi<AppState> & {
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
    })),
  ) as AppStore;
  if (state) store.setState(state);
  return store;
}

export type { AppState, StoreBackend };
