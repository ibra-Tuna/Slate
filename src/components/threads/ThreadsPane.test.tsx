import { fireEvent, screen, within } from '@testing-library/react';
import { displayTitle } from '../../lib/sessionTitle';
import { createAppStore } from '../../store/createAppStore';
import { mockBackend } from '../../test/ipc';
import { renderWithStore } from '../../test/render';
import { relativeTime, threadStatusOf } from './threadStatus';
import { ThreadsPane } from './ThreadsPane';

function addThread(store: ReturnType<typeof createAppStore>, title: string) {
  const tab = store.getState().addTab({ title: 'alpha' });
  const id = store.getState().ensureConversation(tab);
  store.getState().renameConversation(id, title);
  store.getState().appendMessages(id, { id: `m-${id}`, role: 'user', timestamp: new Date().toISOString(), blocks: [{ type: 'text', text: 'hi' }], attachmentIds: [], status: 'complete', variants: [], activeVariant: 0, source: 'user' } as never);
  return id;
}

describe('ThreadsPane', () => {
  it('empty state keeps working', () => {
    mockBackend();
    const store = createAppStore();
    renderWithStore(<ThreadsPane />, { store });
    expect(screen.getByText('No threads yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New session' })).toBeEnabled();
    expect(screen.queryByText('Today')).toBeNull();
  });

  it('lists conversations, pins one and filters', async () => {
    mockBackend();
    const store = createAppStore();
    const id = addThread(store, 'Refactor auth');
    const { user } = renderWithStore(<ThreadsPane />, { store });
    expect(screen.getByRole('button', { name: /^Refactor auth/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Pin thread/ }));
    expect(store.getState().convMeta[id]!.pinned).toBe(true);
    expect(screen.getByRole('list', { name: 'Pinned threads' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Filter threads' }));
    await user.type(screen.getByRole('textbox', { name: 'Search threads' }), 'zzz');
    expect(screen.getByText('No matching threads')).toBeInTheDocument();
  });

  it('shows stable fallback titles, deterministic truncation and the full title tooltip', () => {
    mockBackend();
    const store = createAppStore();
    addThread(store, '   ');
    const long = 'Investigate the session title truncation behaviour across every dense chrome surface without wrapping';
    const longId = addThread(store, long);
    renderWithStore(<ThreadsPane />, { store });
    const list = screen.getByRole('list', { name: 'Threads' });
    expect(within(list).getByRole('button', { name: /^New session/ })).toBeInTheDocument();

    const shown = displayTitle(long);
    const longButton = within(list).getByRole('button', { name: new RegExp(`^${long.slice(0, 20)}`) });
    expect(longButton).toHaveAttribute('title', long);
    expect(within(longButton).getByText(shown)).toBeInTheDocument();
    expect(Array.from(shown)).toHaveLength(72);
    expect(shown.endsWith('…')).toBe(true);
    const pin = screen.getByRole('button', { name: `Pin thread: ${long}` });
    expect(pin).toHaveAttribute('aria-label', `Pin thread: ${long}`);
    expect(longId).toBeTruthy();
  });

  it('only fades edges with hidden overflow content', () => {
    mockBackend();
    const store = createAppStore();
    addThread(store, 'One session');
    renderWithStore(<ThreadsPane />, { store });
    const scroll = screen.getByTestId('threads-scroll');
    // Short list / jsdom zero-size box: no mask at either edge.
    expect(scroll).not.toHaveAttribute('data-fade-top');
    expect(scroll).not.toHaveAttribute('data-fade-bottom');

    let scrollHeight = 400;
    let clientHeight = 300;
    let scrollTop = 0;
    Object.defineProperty(scroll, 'scrollHeight', { configurable: true, get: () => scrollHeight });
    Object.defineProperty(scroll, 'clientHeight', { configurable: true, get: () => clientHeight });
    Object.defineProperty(scroll, 'scrollTop', { configurable: true, get: () => scrollTop, set: (v: number) => { scrollTop = v; } });

    // Overflowing at the top: only the bottom fade.
    fireEvent.scroll(scroll);
    expect(scroll).not.toHaveAttribute('data-fade-top');
    expect(scroll).toHaveAttribute('data-fade-bottom');

    // Middle: both edges.
    scrollTop = 50;
    fireEvent.scroll(scroll);
    expect(scroll).toHaveAttribute('data-fade-top');
    expect(scroll).toHaveAttribute('data-fade-bottom');

    // Bottom: only the top fade.
    scrollTop = 100;
    fireEvent.scroll(scroll);
    expect(scroll).toHaveAttribute('data-fade-top');
    expect(scroll).not.toHaveAttribute('data-fade-bottom');

    // Growing the viewport so the list no longer overflows clears both masks.
    clientHeight = 420;
    fireEvent.scroll(scroll);
    expect(scroll).not.toHaveAttribute('data-fade-top');
    expect(scroll).not.toHaveAttribute('data-fade-bottom');
  });

  it('relative time', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    expect(relativeTime('2026-01-01T11:59:50Z', now)).toBe('now');
    expect(relativeTime('2026-01-01T11:58:00Z', now)).toBe('2m');
    expect(relativeTime('2026-01-01T09:00:00Z', now)).toBe('3h');
    expect(relativeTime('2025-12-30T12:00:00Z', now)).toBe('2d');
  });

  it('SPEED-2: caps the list at the newest 50 threads and loads more on demand', async () => {
    mockBackend();
    const store = createAppStore();
    const conversations = Array.from({ length: 65 }, (_, i) => ({
      id: `c-${i}`, tabId: `t-${i}`, title: `Thread ${String(i).padStart(2, '0')}`,
      updatedAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(), pinned: false, preview: '', status: null,
    }));
    store.setState({ tabs: [], activeTabId: null, conversations });
    renderWithStore(<ThreadsPane />, { store });
    expect(screen.getAllByRole('list', { name: 'Threads' })[0]!.querySelectorAll('li')).toHaveLength(50);
    expect(screen.getByTestId('threads-more')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('threads-more'));
    expect(await screen.findByText('Thread 64')).toBeInTheDocument();
    expect(screen.getAllByRole('list', { name: 'Threads' })[0]!.querySelectorAll('li')).toHaveLength(65);
  });

  it('thread status matches approvals by tab/conversation even when stream runId differs', () => {
    mockBackend();
    const store = createAppStore();
    const id = addThread(store, 'Approval thread');
    const tabId = store.getState().tabs[0]!.id;
    const summary = store.getState().conversations.find(c => c.id === id)!;
    // Local stream runId is not the Rust agent_run id stored on the approval.
    store.getState().setStream(tabId, { status: 'streaming', conversationId: id, runId: 'local-run' });
    store.getState().addApproval({
      runId: 'rust-agent-run', callId: 'call-1', tabId, conversationId: id,
      toolName: 'shell', category: 'shell', argumentsJson: '{}', resolvedTarget: null,
      argv: ['ls'], tainted: false, requestedAt: Date.now(),
    });
    expect(threadStatusOf(store.getState(), summary)).toEqual({ kind: 'approval', text: 'needs approval' });
  });
});
