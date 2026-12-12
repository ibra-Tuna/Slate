import type { StateCreator } from 'zustand';
import type { WorkspaceSlice } from './slices/workspace';
import type { SettingsSlice } from './slices/settings';
import type { LayoutSlice } from './slices/layout';
import type { ToastsSlice } from './slices/toasts';
import type { AppSettings } from '../shared/bindings';

export type AppState = WorkspaceSlice & SettingsSlice & LayoutSlice & ToastsSlice;

/** Side-effect seams. Tests pass spies; Task 1.1 wires `update_settings` / `save_workspace`. */
export interface StoreBackend {
  persistSettings?: (settings: AppSettings) => void | Promise<void>;
  /** Debounce for persistSettings (ms). §5.6: 300 ms. */
  persistDelayMs?: number;
}

export type SliceCreator<T> = StateCreator<AppState, [['zustand/subscribeWithSelector', never]], [], T>;
