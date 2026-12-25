import type { StateCreator } from 'zustand';
import type { WorkspaceSlice } from './slices/workspace';
import type { SettingsSlice } from './slices/settings';
import type { LayoutSlice } from './slices/layout';
import type { ToastsSlice } from './slices/toasts';
import type { ChatSlice } from './slices/chat';
import type { CloudSlice } from './slices/cloud';
import type { StreamSlice } from './slices/stream';
import type { ComposerSlice } from './slices/composer';
import type { ModelsSlice } from './slices/models';
import type { ApprovalsSlice } from './slices/approvals';
import type { AppSettings, Conversation, ProviderKind, SecretStatus, WorkspaceSnapshot } from '../shared/bindings';

export type AppState = WorkspaceSlice & SettingsSlice & LayoutSlice & ToastsSlice & ChatSlice & StreamSlice & ComposerSlice & ModelsSlice & CloudSlice & ApprovalsSlice;

/** Side-effect seams. Tests pass spies; Task 1.1 wires `update_settings` / `save_workspace`. */
export interface StoreBackend {
  persistSettings?: (settings: AppSettings) => void | Promise<void>;
  /** `get_settings`: reload the persisted values after a refused save (CODE-7). */
  loadSettings?: () => Promise<AppSettings>;
  /** Debounce for persistSettings (ms). §5.6: 300 ms. */
  persistDelayMs?: number;
  /** `conversation_save` (Task 1.1). Called after each turn settles. */
  saveConversation?: (conversation: Conversation) => void | Promise<void>;
  /** `conversation_load`: hydrates a restored or lazily opened conversation body. */
  loadConversation?: (id: string) => Promise<Conversation>;
  /** `conversation_delete`: removes the conversation file from app data. */
  deleteConversation?: (id: string) => void | Promise<void>;
  /** `save_workspace`: debounced workspace snapshot (tabs, activeTabId, drafts). */
  persistWorkspace?: (snapshot: WorkspaceSnapshot) => void | Promise<void>;
  /** Debounce for persistWorkspace (ms). Defaults to 400 ms. */
  persistWorkspaceDelayMs?: number;
  /** `open_workspace_tab`: reopens a project folder for a thread whose tab was closed (FEAT-2). */
  openWorkspaceTab?: (path: string) => Promise<import('../shared/bindings').ProjectTabState>;
  /** `close_tab`: aborts the tab stream and forgets its root/draft in Rust. */
  closeTab?: (tabId: string) => void | Promise<void>;
  /** `secret_set` (Task 5.3): the key goes straight to the OS keychain, bound to the endpoint host (SEC-18). */
  secretSet?: (provider: string, secret: string, baseUrl?: string) => void | Promise<void>;
  /** `secret_status` (Task 5.3): `{ stored, hint }`, never the key. */
  secretStatus?: (provider: string, baseUrl?: string | null) => Promise<SecretStatus>;
  /** `secret_delete` (Task 5.3). */
  secretDelete?: (provider: string) => void | Promise<void>;
  /** `provider_models` (v0.2.0): provider model ids; the key stays in Rust. */
  providerModels?: (provider: string, kind: ProviderKind, baseUrl: string) => Promise<string[]>;
}

export type SliceCreator<T> = StateCreator<AppState, [['zustand/subscribeWithSelector', never]], [], T>;
