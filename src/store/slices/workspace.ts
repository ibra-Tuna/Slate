import type { ConversationSummary, ProjectTabState, RightDrawerTab, WorkspaceSnapshot } from '../../shared/bindings';
import type { SliceCreator } from '../types';
import { notifyVoiceTabReplaced } from '../../voice/voiceOwnerEvents';
import { EMPTY_COMPOSER } from './composer';

export interface WorkspaceSlice {
  tabs: ProjectTabState[];
  activeTabId: string | null;
  conversations: ConversationSummary[];
  /** Tabs whose saved workspace folder is missing; value is the missing root path. */
  unavailableTabs: Record<string, string>;
  /** CODE-81: expanded folder paths remembered per project tab across pane switches. */
  expandedFolders: Record<string, string[]>;
  /** Per-tab model override; absent means use the saved global default. */
  tabModels: Record<string, string>;
  /** Per-tab Plan mode (read-only agent turns); absent means Build/Supervised. */
  planModeTabs: Record<string, boolean>;
  setExpandedFolders: (tabId: string, paths: string[]) => void;
  setTabModel: (tabId: string, model: string | null) => void;
  clearTabModelsMatching: (predicate: (model: string) => boolean) => void;
  setPlanMode: (tabId: string, on: boolean) => void;
  togglePlanMode: (tabId: string) => void;
  setActiveTab: (id: string) => void;
  /** Adds a project tab, makes it active and returns its id. */
  addTab: (init?: Partial<ProjectTabState>) => string;
  /** Closes a tab; the right neighbour (else the left) becomes active. Closing the last tab opens a fresh one. */
  closeTab: (id: string) => void;
  cycleTab: (dir: 1 | -1) => void;
  setRightDrawerTab: (pane: RightDrawerTab, tabId?: string) => void;
  /** Replaces a tab that was just repaired with a folder (keeps its session/draft state). */
  replaceTab: (oldId: string, next: ProjectTabState) => void;
  hydrateWorkspace: (snapshot: Pick<WorkspaceSnapshot, 'tabs' | 'conversations'> & {
    activeTabId?: string | null;
    unavailableTabs?: string[];
  }) => void;
  setTabUnavailable: (tabId: string, unavailable: boolean) => void;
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
  unavailableTabs: {},
  expandedFolders: {},
  tabModels: {},
  planModeTabs: {},
  setExpandedFolders: (tabId, paths) => set(s => ({
    expandedFolders: { ...s.expandedFolders, [tabId]: [...new Set(paths)].sort() },
  })),
  setTabModel: (tabId, model) => set(s => {
    const tabModels = { ...s.tabModels };
    if (model) tabModels[tabId] = model;
    else delete tabModels[tabId];
    return { tabModels };
  }),
  clearTabModelsMatching: predicate => set(s => {
    const tabModels = Object.fromEntries(Object.entries(s.tabModels).filter(([, model]) => !predicate(model)));
    return { tabModels };
  }),
  setPlanMode: (tabId, on) => set(s => {
    const planModeTabs = { ...s.planModeTabs };
    if (on) planModeTabs[tabId] = true;
    else delete planModeTabs[tabId];
    return { planModeTabs };
  }),
  togglePlanMode: tabId => set(s => {
    const planModeTabs = { ...s.planModeTabs };
    if (planModeTabs[tabId]) delete planModeTabs[tabId];
    else planModeTabs[tabId] = true;
    return { planModeTabs };
  }),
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
    const unavailableTabs = { ...get().unavailableTabs };
    delete unavailableTabs[id];
    const composers = { ...get().composers };
    delete composers[id];
    const expandedFolders = { ...get().expandedFolders };
    delete expandedFolders[id];
    const tabModels = { ...get().tabModels };
    delete tabModels[id];
    const planModeTabs = { ...get().planModeTabs };
    delete planModeTabs[id];
    // Drop per-tab runtime maps so closed tabs never leak streams/routes/changes in memory.
    const streams = { ...get().streams };
    delete streams[id];
    const routes = { ...get().routes };
    delete routes[id];
    const changes = { ...get().changes };
    delete changes[id];
    if (rest.length === 0) {
      const fresh = makeTab();
      set({ tabs: [fresh], activeTabId: fresh.id, unavailableTabs, composers, expandedFolders, tabModels, planModeTabs, streams, routes, changes });
      return;
    }
    const nextActive = activeTabId === id ? (rest[idx] ?? rest[idx - 1] ?? rest[0]!).id : activeTabId;
    set({ tabs: rest, activeTabId: nextActive, unavailableTabs, composers, expandedFolders, tabModels, planModeTabs, streams, routes, changes });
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
  replaceTab: (oldId, next) => {
    const s = get();
    const prev = s.tabs.find(t => t.id === oldId);
    if (!prev) return;
    // Keep the repaired tab's session/drawer state; the folder root is the only thing that changed.
    const tab = makeTab({
      ...next,
      activeConversationId: prev.activeConversationId ?? next.activeConversationId ?? null,
      openFilePath: prev.openFilePath ?? next.openFilePath ?? null,
      rightDrawerTab: prev.rightDrawerTab ?? next.rightDrawerTab,
      bottomTerminalOpen: prev.bottomTerminalOpen ?? next.bottomTerminalOpen,
    });
    const tabs = s.tabs.map(t => (t.id === oldId ? tab : t));
    const unavailableTabs = { ...s.unavailableTabs };
    delete unavailableTabs[oldId];
    delete unavailableTabs[tab.id];
    const composers = { ...s.composers };
    const oldComposer = composers[oldId];
    if (oldId !== tab.id) {
      delete composers[oldId];
      if (oldComposer) composers[tab.id] = { ...(composers[tab.id] ?? EMPTY_COMPOSER), ...oldComposer, draft: oldComposer.draft || (composers[tab.id]?.draft ?? '') };
    }
    const streams = { ...s.streams };
    if (oldId !== tab.id && streams[oldId]) { streams[tab.id] = streams[oldId]!; delete streams[oldId]; }
    const routes = { ...s.routes };
    if (oldId !== tab.id && routes[oldId]) { routes[tab.id] = routes[oldId]!; delete routes[oldId]; }
    const changes = { ...s.changes };
    if (oldId !== tab.id && changes[oldId]) { changes[tab.id] = changes[oldId]!; delete changes[oldId]; }
    const expandedFolders = { ...s.expandedFolders };
    if (oldId !== tab.id && expandedFolders[oldId]) {
      expandedFolders[tab.id] = expandedFolders[oldId]!;
      delete expandedFolders[oldId];
    }
    const tabModels = { ...s.tabModels };
    if (oldId !== tab.id && tabModels[oldId]) {
      tabModels[tab.id] = tabModels[oldId]!;
      delete tabModels[oldId];
    }
    const planModeTabs = { ...s.planModeTabs };
    if (oldId !== tab.id && planModeTabs[oldId]) {
      planModeTabs[tab.id] = true;
      delete planModeTabs[oldId];
    }
    const conversations = s.conversations.map(c => (c.tabId === oldId ? { ...c, tabId: tab.id } : c));
    const convMeta = Object.fromEntries(
      Object.entries(s.convMeta).map(([id, meta]) => [id, meta.tabId === oldId ? { ...meta, tabId: tab.id } : meta]),
    ) as typeof s.convMeta;
    // Relocating/repairing a project can change its tab id; keep live voice/dictation bound
    // before subscribers see the old tab id disappear.
    if (oldId !== tab.id) notifyVoiceTabReplaced(oldId, tab.id);
    set({
      tabs,
      activeTabId: s.activeTabId === oldId ? tab.id : s.activeTabId,
      unavailableTabs,
      composers,
      expandedFolders,
      conversations,
      convMeta,
      tabModels,
      planModeTabs,
      streams,
      routes,
      changes,
    });
  },
  hydrateWorkspace: snapshot => {
    const seen = new Set<string>();
    const restored = (snapshot.tabs ?? [])
      .filter(t => t && typeof t.id === 'string' && t.id && !seen.has(t.id) && seen.add(t.id))
      .map(t => makeTab(t));
    const tabs = restored.length ? restored : [makeTab()];
    const keep = snapshot.activeTabId && tabs.some(t => t.id === snapshot.activeTabId)
      ? snapshot.activeTabId
      : tabs.some(t => t.id === get().activeTabId) ? get().activeTabId! : tabs[0]!.id;
    const unavailableIds = new Set(snapshot.unavailableTabs ?? []);
    const unavailableTabs: Record<string, string> = {};
    for (const t of tabs) if (unavailableIds.has(t.id) && t.workspaceRoot) unavailableTabs[t.id] = t.workspaceRoot;
    set({ tabs, conversations: snapshot.conversations ?? [], activeTabId: keep, unavailableTabs });
  },
  setTabUnavailable: (tabId, unavailable) => {
    const tab = get().tabs.find(t => t.id === tabId);
    if (!tab) return;
    const next = { ...get().unavailableTabs };
    if (unavailable && tab.workspaceRoot) next[tabId] = tab.workspaceRoot;
    else delete next[tabId];
    set({ unavailableTabs: next });
  },
});
