import { afterEach, describe, expect, it } from 'vitest';
import { hydrate } from './bootstrap';
import type { AppSettings, ChatMessage, Conversation, ConversationSummary, ProjectTabState, WorkspaceSnapshot } from './shared/bindings';
import { createAppStore } from './store/createAppStore';
import { defaultSettings } from './store/defaults';
import { persistenceFor } from './store/persistence';
import { composerOf } from './store/slices/composer';
import { makeTab } from './store/slices/workspace';
import type { StoreBackend } from './store/types';
import { mockBackend } from './test/ipc';

const stores: ReturnType<typeof createAppStore>[] = [];
function makeStore(backend: StoreBackend = {}) {
  const store = createAppStore({ backend });
  stores.push(store);
  return store;
}

afterEach(() => {
  for (const store of stores.splice(0)) persistenceFor(store)?.dispose();
});

function settings(overrides: Partial<AppSettings['ui']> = {}): AppSettings {
  const s = defaultSettings();
  return { ...s, ui: { ...s.ui, ...overrides } };
}

function conversation(id: string, tabId: string, text = 'Saved reply'): Conversation {
  const at = '2026-12-20T10:00:00Z';
  const messages: ChatMessage[] = [
    { id: `${id}-u`, role: 'user', timestamp: at, model: null, blocks: [{ type: 'text', id: 'b1', content: 'Saved question' }], tokenUsage: null, attachmentIds: [], status: 'complete', error: null, variants: [], activeVariant: 0, source: 'typed' },
    { id: `${id}-a`, role: 'assistant', timestamp: at, model: 'slate-chat', blocks: [{ type: 'text', id: 'b2', content: text }], tokenUsage: null, attachmentIds: [], status: 'complete', error: null, variants: [], activeVariant: 0, source: 'typed' },
  ];
  return { schemaVersion: 1, id, tabId, title: 'Restored thread', createdAt: at, updatedAt: at, pinned: false, messages };
}

function summary(c: Conversation): ConversationSummary {
  return { id: c.id, tabId: c.tabId, title: c.title, updatedAt: c.updatedAt, pinned: c.pinned, preview: 'Saved question', status: null };
}

function snapshot(overrides: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot {
  return {
    schemaVersion: 1,
    tabs: [],
    activeTabId: null,
    settings: settings(),
    drafts: {},
    conversations: [],
    unavailableTabs: [],
    notices: [],
    ...overrides,
  };
}

function mockWorkspace(snap: WorkspaceSnapshot) {
  mockBackend({
    load_workspace: () => snap,
    list_models: () => [],
  });
}

describe('boot hydration', () => {
  it('restores tabs, activeTabId, per-tab state, drafts and conversation bodies before resolving', async () => {
    const c2 = conversation('c2', 't2');
    const bodyRequests: string[] = [];
    const snapshotTabs: ProjectTabState[] = [
      makeTab({ id: 't1', title: 'One', workspaceRoot: '/missing/one', openFilePath: 'README.md', rightDrawerTab: 'session', bottomTerminalOpen: true }),
      makeTab({ id: 't2', title: 'Two', workspaceRoot: '/repo/two', activeConversationId: 'c2' }),
    ];
    mockWorkspace(snapshot({
      tabs: snapshotTabs,
      activeTabId: 't2',
      drafts: { t1: 'draft one', t2: 'draft two', stale: 'keep me' },
      conversations: [summary(c2)],
      unavailableTabs: ['t1'],
    }));
    const store = makeStore({
      loadConversation: async id => { bodyRequests.push(id); return c2; },
    });
    await hydrate(store, { persist: { listen: false } }).settings;

    const st = store.getState();
    expect(st.activeTabId).toBe('t2');
    expect(st.tabs.map(t => t.id)).toEqual(['t1', 't2']);
    expect(st.tabs[0]).toMatchObject({ openFilePath: 'README.md', rightDrawerTab: 'session', bottomTerminalOpen: true });
    expect(st.tabs[1]).toMatchObject({ activeConversationId: 'c2', workspaceRoot: '/repo/two' });
    expect(st.unavailableTabs).toEqual({ t1: '/missing/one' });
    expect(bodyRequests).toEqual(['c2']);
    expect(st.messages.c2?.map(m => m.blocks[0])).toHaveLength(2);
    expect(st.convMeta.c2?.title).toBe('Restored thread');
    expect(st.conversations.map(c => c.id)).toEqual(['c2']);
    expect(composerOf(st, 't1').draft).toBe('draft one');
    expect(composerOf(st, 't2').draft).toBe('draft two');
    expect(composerOf(st, 'stale').draft).toBe('keep me');
  });

  it('never leaves a restored tab on an empty transcript when conversation_load fails', async () => {
    const c = conversation('c1', 't1');
    mockWorkspace(snapshot({
      tabs: [makeTab({ id: 't1', title: 'One', activeConversationId: 'c1' })],
      activeTabId: 't1',
      conversations: [summary(c)],
    }));
    const store = makeStore({ loadConversation: async () => { throw { kind: 'Io', message: 'gone' }; } });
    await hydrate(store, { persist: { listen: false } }).settings;

    const st = store.getState();
    expect(st.tabs[0]!.activeConversationId).toBeNull();
    expect(st.messages.c1).toBeUndefined();
    expect(st.toasts.some(t => /conversation could not be loaded/i.test(t.message))).toBe(true);
  });

  it('newSession opens one fresh tab while keeping history summaries and drafts', async () => {
    const c = conversation('c1', 'old-tab');
    let loaded = 0;
    mockWorkspace(snapshot({
      settings: settings({ startup: 'newSession' }),
      tabs: [makeTab({ id: 'old-tab', title: 'Old', workspaceRoot: '/repo/old', activeConversationId: 'c1' })],
      activeTabId: 'old-tab',
      drafts: { 'old-tab': 'old draft' },
      conversations: [summary(c)],
    }));
    const store = makeStore({ loadConversation: async () => { loaded++; return c; } });
    await hydrate(store, { persist: { listen: false } }).settings;

    const st = store.getState();
    expect(st.tabs).toHaveLength(1);
    expect(st.tabs[0]!.id).not.toBe('old-tab');
    expect(st.tabs[0]!.activeConversationId).toBeNull();
    expect(st.activeTabId).toBe(st.tabs[0]!.id);
    expect(st.conversations.map(x => x.id)).toEqual(['c1']);
    expect(composerOf(st, 'old-tab').draft).toBe('old draft');
    expect(loaded).toBe(0);
  });

  it('empty restoreLast snapshot still exposes one fresh tab', async () => {
    mockWorkspace(snapshot());
    const store = makeStore();
    await hydrate(store, { persist: { listen: false } }).settings;
    expect(store.getState().tabs).toHaveLength(1);
    expect(store.getState().activeTabId).toBe(store.getState().tabs[0]!.id);
  });

  it('falls back to get_settings and still leaves a usable fresh tab when load_workspace fails', async () => {
    mockBackend({
      load_workspace: () => Promise.reject({ kind: 'Internal', message: 'boom' }),
      get_settings: () => settings({ startup: 'newSession' }),
      list_models: () => [],
    });
    const store = makeStore();
    await hydrate(store, { persist: { listen: false } }).settings;
    expect(store.getState().settings.ui.startup).toBe('newSession');
    expect(store.getState().tabs).toHaveLength(1);
  });
});
