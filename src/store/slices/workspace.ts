import type { ConversationSummary, ProjectTabState, RightDrawerTab, WorkspaceSnapshot } from '../../shared/bindings';
import type { SliceCreator } from '../types';

export interface WorkspaceSlice {
  tabs: ProjectTabState[];
  activeTabId: string | null;
  conversations: ConversationSummary[];
  setActiveTab: (id: string) => void;
  /** Adds a project tab, makes it active and returns its id. */
  addTab: (init?: Partial<ProjectTabState>) => string;
  /** Closes a tab; the right neighbour (else the left) becomes active. Closing the last tab opens a fresh one. */
  closeTab: (id: string) => void;
  cycleTab: (dir: 1 | -1) => void;
  setRightDrawerTab: (pane: RightDrawerTab, tabId?: string) => void;
  hydrateWorkspace: (snapshot: Pick<WorkspaceSnapshot, 'tabs' | 'conversations'>) => void;
}

let seq = 0;
export const newTabId = () =>
  `tab-${Date.now().toString(36)}-${(++seq).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export function makeTab(init: Partial<ProjectTabState> = {}): ProjectTabState {
  return {
    id: init.id ?? newTabId(),
    title: init.title ?? 'New project',
    workspaceRoot: init.workspaceRoot ?? '',
    isWorktree: init.isWorktree ?? false,
    worktreeBranch: init.worktreeBranch ?? null,
    activeConversationId: init.activeConversationId ?? null,
    openFilePath: init.openFilePath ?? null,
    rightDrawerTab: init.rightDrawerTab ?? 'changes',
    bottomTerminalOpen: init.bottomTerminalOpen ?? false,
  };
}

export const createWorkspaceSlice: SliceCreator<WorkspaceSlice> = (set, get) => ({
  tabs: [],
  activeTabId: null,
  conversations: [],
  setActiveTab: id => {
    if (get().tabs.some(t => t.id === id)) set({ activeTabId: id });
  },
  addTab: init => {
    const tab = makeTab(init);
    set(s => ({ tabs: [...s.tabs, tab], activeTabId: tab.id }));
    return tab.id;
  },
  closeTab: id => {
    const { tabs, activeTabId } = get();
    const idx = tabs.findIndex(t => t.id === id);
    if (idx < 0) return;
    const rest = tabs.filter(t => t.id !== id);
    if (rest.length === 0) {
      const fresh = makeTab();
      set({ tabs: [fresh], activeTabId: fresh.id });
      return;
    }
    const nextActive = activeTabId === id ? (rest[idx] ?? rest[idx - 1] ?? rest[0]!).id : activeTabId;
    set({ tabs: rest, activeTabId: nextActive });
  },
  cycleTab: dir => {
    const { tabs, activeTabId } = get();
    if (tabs.length < 2) return;
    const idx = Math.max(0, tabs.findIndex(t => t.id === activeTabId));
    set({ activeTabId: tabs[(idx + dir + tabs.length) % tabs.length]!.id });
  },
  setRightDrawerTab: (pane, tabId) => {
    const target = tabId ?? get().activeTabId;
    set(s => ({ tabs: s.tabs.map(t => (t.id === target ? { ...t, rightDrawerTab: pane } : t)) }));
  },
  hydrateWorkspace: snapshot => {
    const tabs = snapshot.tabs.length ? snapshot.tabs : [makeTab()];
    const keep = tabs.some(t => t.id === get().activeTabId) ? get().activeTabId : tabs[0]!.id;
    set({ tabs, conversations: snapshot.conversations, activeTabId: keep });
  },
});
