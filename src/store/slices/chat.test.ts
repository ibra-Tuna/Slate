import { describe, expect, it } from 'vitest';
import type { Conversation, ConversationSummary, ProjectTabState } from '../../shared/bindings';
import { createAppStore } from '../createAppStore';
import { activeConversationId } from './chat';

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
