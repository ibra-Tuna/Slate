import { screen } from '@testing-library/react';
import { createAppStore } from '../../store/createAppStore';
import { mockBackend } from '../../test/ipc';
import { renderWithStore } from '../../test/render';
import { relativeTime } from './threadStatus';
import { ThreadsPane } from './ThreadsPane';

describe('ThreadsPane', () => {
  it('empty state keeps working', () => {
    mockBackend();
    const store = createAppStore();
    renderWithStore(<ThreadsPane />, { store });
    expect(screen.getByText('No threads yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New session' })).toBeEnabled();
  });

  it('lists conversations, pins one and filters', async () => {
    mockBackend();
    const store = createAppStore();
    const tab = store.getState().addTab({ title: 'alpha' });
    const id = store.getState().ensureConversation(tab);
    store.getState().renameConversation(id, 'Refactor auth');
    store.getState().appendMessages(id, { id: 'm1', role: 'user', timestamp: new Date().toISOString(), blocks: [{ type: 'text', text: 'hi' }], attachmentIds: [], status: 'complete', variants: [], activeVariant: 0, source: 'user' } as never);
    const { user } = renderWithStore(<ThreadsPane />, { store });
    expect(screen.getByRole('button', { name: /^Refactor auth/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Pin thread/ }));
    expect(store.getState().convMeta[id]!.pinned).toBe(true);
    expect(screen.getByRole('list', { name: 'Pinned threads' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Filter threads' }));
    await user.type(screen.getByRole('textbox', { name: 'Search threads' }), 'zzz');
    expect(screen.getByText('No matching threads')).toBeInTheDocument();
  });

  it('relative time', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    expect(relativeTime('2026-01-01T11:59:50Z', now)).toBe('now');
    expect(relativeTime('2026-01-01T11:58:00Z', now)).toBe('2m');
    expect(relativeTime('2026-01-01T09:00:00Z', now)).toBe('3h');
    expect(relativeTime('2025-12-30T12:00:00Z', now)).toBe('2d');
  });
});
