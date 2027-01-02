import { afterEach, describe, expect, it, vi } from 'vitest';
import { createChatController } from '../chat/chatController';
import type { ChatMessage, Conversation, WorkspaceSnapshot } from '../shared/bindings';
import { createAppStore } from './createAppStore';
import { attachPersistence, freezePersistence, persistenceFor } from './persistence';
import { composerOf } from './slices/composer';

const stores: ReturnType<typeof createAppStore>[] = [];
function makeStore(opts: Parameters<typeof createAppStore>[0] = {}) {
  const store = createAppStore(opts);
  stores.push(store);
  return store;
}

afterEach(() => {
  for (const store of stores.splice(0)) persistenceFor(store)?.dispose();
  vi.useRealTimers();
});

const msg = (id: string, content: string): ChatMessage => ({
  id, role: 'user', timestamp: '2026-12-20T10:00:00Z', model: null,
  blocks: [{ type: 'text', id: `${id}-b`, content }], tokenUsage: null, attachmentIds: [],
  status: 'complete', error: null, variants: [], activeVariant: 0, source: 'typed',
});

const conv = (id: string, tabId: string): Conversation => ({
  schemaVersion: 1, id, tabId, title: 'Loaded thread', createdAt: '2026-12-20T10:00:00Z',
  updatedAt: '2026-12-20T10:00:00Z', pinned: false, messages: [msg('u1', 'hello')],
});

describe('workspace auto-save', () => {
  it('debounces tab/draft changes and includes activeTabId, drafts and tab state', async () => {
    vi.useFakeTimers();
    const snapshots: WorkspaceSnapshot[] = [];
    const store = makeStore({
      backend: { persistWorkspace: s => { snapshots.push(s); }, persistWorkspaceDelayMs: 300 },
    });
    const tab = store.getState().addTab({ title: 'alpha' });
    const ctl = attachPersistence(store, { delayMs: 300, listen: false });
    store.getState().setDraft(tab, 'half a prompt');
    store.getState().setDraft(tab, 'a longer draft');
    expect(snapshots).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(299);
    expect(snapshots).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({ activeTabId: tab, drafts: { [tab]: 'a longer draft' } });
    expect(snapshots[0]!.tabs[0]).toMatchObject({ id: tab, title: 'alpha' });
    ctl.flushWorkspace();
  });

  it('freezePersistence stops scheduled and unload saves after a backup restore', async () => {
    vi.useFakeTimers();
    const saved: Conversation[] = [];
    let workspaces = 0;
    let settingsWrites = 0;
    const store = makeStore({
      backend: {
        persistWorkspace: () => { workspaces += 1; },
        saveConversation: c => { saved.push(c); },
        persistSettings: () => { settingsWrites += 1; },
      },
    });
    const tab = store.getState().addTab({ title: 'alpha' });
    const cid = store.getState().ensureConversation(tab);
    store.getState().appendMessages(cid, msg('u1', 'hello'));
    const ctl = attachPersistence(store, { delayMs: 10, conversationDelayMs: 10, listen: false });
    store.getState().setDraft(tab, 'unsaved draft');
    store.getState().ensureConversation(tab);
    freezePersistence(store);
    await vi.advanceTimersByTimeAsync(1000);
    await ctl.flushAll(true);
    store.getState().updateSettings({ contextLength: 4096 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(workspaces).toBe(0);
    expect(saved).toHaveLength(0);
    expect(settingsWrites).toBe(0);
  });

  it('deleteConversation waits for an in-flight save before deleting the file', async () => {
    const order: string[] = [];
    let releaseSave!: () => void;
    const store = makeStore({
      backend: {
        saveConversation: () => {
          order.push('save-start');
          return new Promise<void>(resolve => { releaseSave = resolve; }).then(() => { order.push('save-end'); });
        },
        deleteConversation: () => { order.push('delete'); },
      },
    });
    const tab = store.getState().addTab({ title: 'alpha' });
    const cid = store.getState().ensureConversation(tab);
    store.getState().appendMessages(cid, msg('u1', 'hello'));
    const ctl = attachPersistence(store, { listen: false });
    const saving = ctl.saveConversationNow(cid);
    const deleting = store.getState().deleteConversation(cid);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(order).toEqual(['save-start']);
    releaseSave();
    await Promise.all([saving, deleting]);
    expect(order).toEqual(['save-start', 'save-end', 'delete']);
  });

  it('freezePersistence prevents an already-queued conversation save from writing', async () => {
    const saved: Conversation[] = [];
    const store = makeStore({
      backend: { saveConversation: c => { saved.push(c); } },
    });
    const tab = store.getState().addTab({ title: 'alpha' });
    const cid = store.getState().ensureConversation(tab);
    store.getState().appendMessages(cid, msg('u1', 'hello'));
    const ctl = attachPersistence(store, { listen: false });
    const pending = ctl.saveConversationNow(cid);
    freezePersistence(store);
    await pending;
    expect(saved).toHaveLength(0);
  });

  it('flushes immediately when a tab switches conversation', async () => {
    vi.useFakeTimers();
    const snapshots: WorkspaceSnapshot[] = [];
    const store = makeStore({
      backend: { persistWorkspace: s => { snapshots.push(s); }, persistWorkspaceDelayMs: 30_000 },
    });
    const tab = store.getState().addTab({ title: 'alpha' });
    attachPersistence(store, { delayMs: 30_000, listen: false });
    store.getState().openConversation(tab, 'c9');
    await Promise.resolve();
    await Promise.resolve();
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]!.tabs[0]!.activeConversationId).toBe('c9');
  });

  it('closeTab calls close_tab before flushing the workspace without the tab', async () => {
    const order: string[] = [];
    const snapshots: WorkspaceSnapshot[] = [];
    const store = makeStore({
      backend: {
        closeTab: async id => { order.push(`close:${id}`); },
        persistWorkspace: s => { order.push('save'); snapshots.push(s); },
      },
    });
    const a = store.getState().addTab({ title: 'alpha' });
    const b = store.getState().addTab({ title: 'beta' });
    store.getState().setDraft(a, 'discard me');
    const ctl = attachPersistence(store, { delayMs: 30_000, listen: false });
    store.getState().closeTab(a);
    await vi.waitFor(() => expect(snapshots.length).toBeGreaterThan(0));
    expect(order[0]).toBe(`close:${a}`);
    expect(order).toContain('save');
    expect(snapshots.at(-1)!.tabs.map(t => t.id)).toEqual([b]);
    expect(snapshots.at(-1)!.drafts[a]).toBeUndefined();
    expect(composerOf(store.getState(), a).draft).toBe('');
    await ctl.flushAll();
  });

  it('hydrates a conversation body on openConversation before activating it', async () => {
    const c = conv('c1', 't1');
    const store = makeStore({ backend: { loadConversation: async () => c } });
    const tab = store.getState().addTab({ title: 'alpha' });
    attachPersistence(store, { delayMs: 30_000, listen: false });
    const opening = store.getState().openConversation(tab, 'c1');
    expect(store.getState().tabs[0]!.activeConversationId).toBeNull();
    await opening;
    expect(store.getState().tabs[0]!.activeConversationId).toBe('c1');
    expect(store.getState().messages.c1).toHaveLength(1);
    expect(store.getState().conversations.some(x => x.id === 'c1')).toBe(true);
  });

  it('debounces conversation saves after renames', async () => {
    vi.useFakeTimers();
    const saved: Conversation[] = [];
    const store = makeStore({
      backend: { saveConversation: c => { saved.push(c); } },
    });
    const tab = store.getState().addTab({ title: 'alpha' });
    const cid = store.getState().ensureConversation(tab);
    store.getState().appendMessages(cid, msg('m1', 'hi'));
    attachPersistence(store, { conversationDelayMs: 200, listen: false });
    store.getState().renameConversation(cid, 'Renamed thread');
    expect(saved).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ id: cid, title: 'Renamed thread' });
  });

  it('send flushes the workspace and saves the conversation immediately', async () => {
    const saved: Conversation[] = [];
    const snapshots: WorkspaceSnapshot[] = [];
    const store = makeStore({
      backend: {
        persistWorkspace: s => { snapshots.push(s); },
        saveConversation: c => { saved.push(c); },
      },
    });
    const tab = store.getState().addTab({ title: 'alpha' });
    store.getState().setModels([{ name: 'slate-chat', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
    store.getState().setDraft(tab, 'hello there');
    attachPersistence(store, { delayMs: 30_000, listen: false });
    const ctl = createChatController(store, {
      streamChat: () => new Promise(() => {}),
      abortStream: async () => null,
      makeChannel: () => ({ onmessage: () => {} }) as never,
      scheduler: { request: () => 0, cancel: () => {} },
    });
    expect(ctl.send(tab)).toBe('sent');
    await vi.waitFor(() => expect(saved.length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(snapshots.length).toBeGreaterThan(0));
    expect(saved.at(-1)!.messages.length).toBeGreaterThanOrEqual(2);
    expect(snapshots.at(-1)!.drafts[tab]).toBeUndefined();
  });

  it('flushAll flushes pending settings writes immediately', async () => {
    const persisted: unknown[] = [];
    const store = makeStore({
      backend: {
        persistSettings: s => { persisted.push(s); },
        persistDelayMs: 30_000,
        persistWorkspaceDelayMs: 30_000,
      },
    });
    const ctl = attachPersistence(store, { delayMs: 30_000, listen: false });
    store.getState().updateSettings({ ui: { showHints: false } });
    expect(persisted).toHaveLength(0);
    await ctl.flushAll();
    expect(persisted).toHaveLength(1);
    expect((persisted[0] as { ui: { showHints: boolean } }).ui.showHints).toBe(false);
  });

  it('a forced close flush saves an in-flight streaming conversation', async () => {
    const saved: Conversation[] = [];
    const store = makeStore({ backend: { saveConversation: c => { saved.push(c); } } });
    const tab = store.getState().addTab({ title: 'alpha' });
    const cid = store.getState().ensureConversation(tab);
    store.getState().appendMessages(cid, msg('m1', 'hi'));
    const ctl = attachPersistence(store, { conversationDelayMs: 30_000, listen: false });
    store.getState().setStream(tab, { status: 'streaming', conversationId: cid });
    store.getState().patchMessage(cid, 'm1', m => ({ ...m, blocks: [{ type: 'text', id: 'm1-b', content: 'hi there' }] }));
    expect(saved).toHaveLength(0);
    await ctl.flushAll(true);
    expect(saved).toHaveLength(1);
    expect(saved[0]!.messages[0]!.blocks[0]).toMatchObject({ content: 'hi there' });
  });

  it('CODE-63: saves a queued follow-up with the draft in restore order', async () => {
    vi.useFakeTimers();
    const snapshots: WorkspaceSnapshot[] = [];
    const store = makeStore({ backend: { persistWorkspace: s => { snapshots.push(s); }, persistWorkspaceDelayMs: 50 } });
    const tab = store.getState().addTab({ title: 'alpha' });
    attachPersistence(store, { delayMs: 50, listen: false });
    store.getState().setDraft(tab, 'typed draft');
    store.getState().setQueued(tab, { text: 'queued follow-up', attachments: [], queuedAt: 1 });
    await vi.advanceTimersByTimeAsync(50);
    expect(snapshots.at(-1)!.drafts[tab]).toBe('queued follow-up\n\ntyped draft');
  });

  it('SURV-2: saves a running answer at most every 5 s as a stopped copy without changing the screen', async () => {
    vi.useFakeTimers();
    const saved: Conversation[] = [];
    const store = makeStore({ backend: { saveConversation: c => { saved.push(c); } } });
    const tab = store.getState().addTab({ title: 'alpha' });
    const cid = store.getState().ensureConversation(tab);
    store.getState().appendMessages(cid, msg('u1', 'question'), msg('a1', ''));
    const ctl = attachPersistence(store, { conversationDelayMs: 30_000, listen: false });
    store.getState().setStream(tab, { status: 'streaming', conversationId: cid, messageId: 'a1' });
    store.getState().patchMessage(cid, 'a1', m => ({ ...m, blocks: [{ type: 'text', id: 'a1-b', content: 'partial answer' }] }));
    await vi.advanceTimersByTimeAsync(1);
    expect(saved.length).toBe(1);
    expect(saved[0]!.messages.find(m => m.id === 'a1')!.status).toBe('stopped');
    // The on-screen message keeps streaming status complete until settle.
    expect(store.getState().messages[cid]!.find(m => m.id === 'a1')!.status).toBe('complete');
    // More tokens inside 5 s are not written more often than the throttle.
    store.getState().patchMessage(cid, 'a1', m => ({ ...m, blocks: [{ type: 'text', id: 'a1-b', content: 'partial answer more' }] }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(saved.length).toBe(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(saved.length).toBe(2);
    expect(saved[1]!.messages.find(m => m.id === 'a1')!.blocks[0]).toMatchObject({ content: 'partial answer more' });
    expect(saved[1]!.messages.find(m => m.id === 'a1')!.status).toBe('stopped');
    ctl.dispose();
  });
});
