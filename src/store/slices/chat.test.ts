import { describe, expect, it } from 'vitest';
import type { Conversation, ConversationSummary, ProjectTabState } from '../../shared/bindings';
import { createAppStore } from '../createAppStore';
import { activeConversationId } from './chat';
import { activeModelOf } from './models';

const openedTab: ProjectTabState = {
  id: 'reopened-tab', title: 'shop', workspaceRoot: '/home/dev/shop', isWorktree: false, worktreeBranch: null,
  activeConversationId: null, openFilePath: null, rightDrawerTab: 'changes', bottomTerminalOpen: false,
};

describe('FEAT-2: closed-project threads reopen their folder', () => {
  it('openConversation reopens the saved project folder instead of using the tab in front', async () => {
    const store = createAppStore({
      backend: {
        openWorkspaceTab: async path => {
          expect(path).toBe('/home/dev/shop');
          return openedTab;
        },
      },
    });
    const blog = store.getState().addTab({ title: 'blog', workspaceRoot: '/home/dev/blog' });
    const summary = {
      id: 'c-shop', tabId: 'closed-shop-tab', title: 'Shop thread', updatedAt: '2026-12-20T10:00:00Z',
      pinned: false, preview: '', status: null, workspaceRoot: '/home/dev/shop',
    } as ConversationSummary & { workspaceRoot: string };
    store.setState({ conversations: [summary] });
    await store.getState().openConversation('closed-shop-tab', 'c-shop');
    const st = store.getState();
    expect(st.tabs.some(t => t.id === blog && t.workspaceRoot === '/home/dev/blog')).toBe(true);
    const target = st.tabs.find(t => t.activeConversationId === 'c-shop');
    expect(target).toBeDefined();
    expect(target!.workspaceRoot).toBe('/home/dev/shop');
    expect(target!.id).not.toBe(blog);
    expect(activeConversationId(st)).toBe('c-shop');
  });

  it('missing folders open the thread in a new unavailable tab and keep the other project untouched', async () => {
    const store = createAppStore({
      backend: { openWorkspaceTab: async () => { throw { kind: 'Io', message: 'missing' }; } },
    });
    const blog = store.getState().addTab({ title: 'blog', workspaceRoot: '/home/dev/blog' });
    const summary = {
      id: 'c-gone', tabId: 'closed-tab', title: 'Gone thread', updatedAt: '2026-12-20T10:00:00Z',
      pinned: false, preview: '', status: null, workspaceRoot: '/home/dev/gone',
    } as ConversationSummary & { workspaceRoot: string };
    store.setState({ conversations: [summary] });
    await store.getState().openConversation('closed-tab', 'c-gone');
    const st = store.getState();
    const target = st.tabs.find(t => t.activeConversationId === 'c-gone')!;
    expect(target.workspaceRoot).toBe('/home/dev/gone');
    expect(target.id).not.toBe(blog);
    expect(st.unavailableTabs[target.id]).toBe('/home/dev/gone');
    expect(st.toasts.some(t => t.tone === 'danger')).toBe(true);
    expect(store.getState().tabs.find(t => t.id === blog)!.activeConversationId).toBeNull();
  });

  it('evicts least-recently-used conversation bodies beyond four', () => {
    const store = createAppStore();
    const tab = store.getState().addTab({ title: 'alpha', workspaceRoot: '/repo/alpha' });
    for (let i = 1; i <= 5; i++) {
      const c: Conversation = {
        schemaVersion: 1, id: `c${i}`, tabId: tab, title: `Thread ${i}`, createdAt: '2026-12-20T10:00:00Z',
        updatedAt: '2026-12-20T10:00:00Z', pinned: false,
        messages: [{ id: `m${i}`, role: 'user', timestamp: '2026-12-20T10:00:00Z', model: null, blocks: [{ type: 'text', id: `b${i}`, content: `hi ${i}` }], tokenUsage: null, attachmentIds: [], status: 'complete', error: null, variants: [], activeVariant: 0, source: 'typed' }],
      };
      store.getState().hydrateConversation(c);
    }
    expect(store.getState().messages.c1).toBeUndefined();
    expect(store.getState().messages.c2).toBeDefined();
    expect(store.getState().messages.c5).toBeDefined();
    // Summaries stay available so the thread can be reopened from disk.
    expect(store.getState().conversations.some(c => c.id === 'c1')).toBe(true);
  });

  it('keeps a just-written conversation over the LRU while protected bodies fill the limit', () => {
    const store = createAppStore();
    const tab = store.getState().addTab({ id: 't1', title: 'alpha', workspaceRoot: '/repo/alpha' } as never);
    const conv = (id: string): Conversation => ({
      schemaVersion: 1, id, tabId: tab, title: id, createdAt: '2026-12-20T10:00:00Z',
      updatedAt: '2026-12-20T10:00:00Z', pinned: false,
      messages: [{ id: `m-${id}`, role: 'user', timestamp: '2026-12-20T10:00:00Z', model: null, blocks: [{ type: 'text', id: `b-${id}`, content: 'hi' }], tokenUsage: null, attachmentIds: [], status: 'complete', error: null, variants: [], activeVariant: 0, source: 'typed' }],
    });
    for (const id of ['c1', 'c2', 'c3']) store.getState().hydrateConversation(conv(id));
    store.getState().updateSettings({ memoryProfile: 'low' });
    store.setState(s => ({ tabs: s.tabs.map(t => (t.id === tab ? { ...t, activeConversationId: 'c1' } : t)) }));
    store.getState().setStream('t1', { status: 'streaming', conversationId: 'c2' });
    // Active c1 + streaming c2 fill the low limit (2); writing c3 must not evict it before save.
    store.getState().setMessages('c3', [{ ...conv('c3').messages[0]!, id: 'm-c3-new' }]);
    expect(store.getState().messages.c3).toBeDefined();
    expect(store.getState().messages.c3![0]!.id).toBe('m-c3-new');
  });

  it('falls back when a tab model override was deleted', () => {
    const store = createAppStore();
    const tab = store.getState().addTab({ title: 'alpha' });
    store.getState().setModels([{ name: 'qwen3:4b', modifiedAt: '', sizeBytes: 1, details: { families: [] } }]);
    store.getState().setTabModel(tab, 'deleted-model');
    expect(activeModelOf(store.getState())).toBe('qwen3:4b');
  });

  it('a new conversation wins over an older in-flight tab load', async () => {
    let release!: (c: Conversation) => void;
    const pending = new Promise<Conversation>(resolve => { release = resolve; });
    const store = createAppStore({ backend: { loadConversation: () => pending } });
    const tab = store.getState().addTab({ title: 'alpha', workspaceRoot: '/repo/alpha', activeConversationId: 'old' } as never);
    const old: Conversation = {
      schemaVersion: 1, id: 'old', tabId: tab, title: 'Old', createdAt: '2026-12-20T10:00:00Z',
      updatedAt: '2026-12-20T10:00:00Z', pinned: false,
      messages: [{ id: 'mo', role: 'user', timestamp: '2026-12-20T10:00:00Z', model: null, blocks: [{ type: 'text', id: 'bo', content: 'old' }], tokenUsage: null, attachmentIds: [], status: 'complete', error: null, variants: [], activeVariant: 0, source: 'typed' }],
    };
    const opening = store.getState().openConversation(tab, 'old');
    await Promise.resolve();
    const fresh = store.getState().ensureConversation(tab);
    expect(fresh).not.toBe('old');
    release(old);
    await opening;
    expect(store.getState().tabs.find(t => t.id === tab)!.activeConversationId).toBe(fresh);
  });

  it('scales the hydrated conversation LRU with the memory profile', () => {
    const conversation = (i: number): Conversation => ({
      schemaVersion: 1, id: `p${i}`, tabId: 'tab', title: `Thread ${i}`, createdAt: '2026-12-20T10:00:00Z',
      updatedAt: '2026-12-20T10:00:00Z', pinned: false,
      messages: [{ id: `m${i}`, role: 'user', timestamp: '2026-12-20T10:00:00Z', model: null, blocks: [{ type: 'text', id: `b${i}`, content: `hi ${i}` }], tokenUsage: null, attachmentIds: [], status: 'complete', error: null, variants: [], activeVariant: 0, source: 'typed' }],
    });
    const low = createAppStore();
    low.getState().updateSettings({ memoryProfile: 'low' });
    low.getState().addTab({ id: 'tab', title: 'alpha' } as never);
    for (let i = 1; i <= 3; i++) low.getState().hydrateConversation(conversation(i));
    expect(low.getState().messages.p1).toBeUndefined();
    expect(low.getState().messages.p3).toBeDefined();

    const keep = createAppStore();
    keep.getState().updateSettings({ memoryProfile: 'keep' });
    keep.getState().addTab({ id: 'tab', title: 'alpha' } as never);
    for (let i = 1; i <= 8; i++) keep.getState().hydrateConversation(conversation(i));
    expect(keep.getState().messages.p1).toBeDefined();
    expect(keep.getState().messages.p8).toBeDefined();
  });

  it('hydrated conversations remember their workspaceRoot for later reopen', () => {
    const store = createAppStore();
    const tab = store.getState().addTab({ title: 'alpha', workspaceRoot: '/repo/alpha' });
    const c: Conversation = {
      schemaVersion: 1, id: 'c1', tabId: tab, title: 'Thread', createdAt: '2026-12-20T10:00:00Z',
      updatedAt: '2026-12-20T10:00:00Z', pinned: false,
      messages: [{ id: 'm1', role: 'user', timestamp: '2026-12-20T10:00:00Z', model: null, blocks: [{ type: 'text', id: 'b1', content: 'hi' }], tokenUsage: null, attachmentIds: [], status: 'complete', error: null, variants: [], activeVariant: 0, source: 'typed' }],
    };
    store.getState().hydrateConversation(c);
    const summary = store.getState().conversations.find(x => x.id === 'c1') as ConversationSummary & { workspaceRoot?: string };
    expect(summary.workspaceRoot).toBe('/repo/alpha');
    expect(store.getState().convMeta.c1?.workspaceRoot).toBe('/repo/alpha');
  });
});
