import { describe, expect, it } from 'vitest';
import type { FileChangeRecord } from '../../shared/bindings';
import { createAppStore } from '../../store/createAppStore';
import { mockBackend } from '../../test/ipc';
import { renderWithStore, screen, waitFor } from '../../test/render';
import { RightDrawer } from './RightDrawer';

const rec = (id: string, tabId: string, conversationId: string): FileChangeRecord => ({
  id, tabId, conversationId, filePath: `src/${id}.ts`, snapshotPath: 's', preEditHash: 'h', timestamp: '2026-12-12T10:00:00Z',
  hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: [{ kind: 'remove', text: 'a' }, { kind: 'add', text: 'b' }] }],
});

function setup(handler?: () => Promise<unknown> | unknown) {
  const store = createAppStore();
  const tabId = store.getState().addTab({ id: 't1', title: 'T' } as never);
  const conversationId = store.getState().ensureConversation(tabId);
  const list = [rec('one', tabId, conversationId)];
  store.getState().setChanges(tabId, list);
  store.setState({ viewportWidth: 1440 });
  store.getState().toggleInspector();
  const calls = mockBackend({ list_changes: handler ?? (() => list) });
  return { store, list, calls };
}

describe('inspector panes', () => {
  it('labels the dev-server pane Run, gates it with a reason, and mounts other panes on demand', async () => {
    const { user } = renderWithStore(<RightDrawer />, { store: setup().store });
    const inspector = await screen.findByRole('complementary', { name: 'Inspector' });
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map(t => t.textContent)).toEqual(['Review', 'Files', 'Run', 'Session']);
    await screen.findByText('src/one.ts', undefined, { timeout: 5000 });
    expect(inspector).toHaveTextContent('src/one.ts');

    // Session is not mounted until opened; then it stays mounted for the rest of the session.
    expect(screen.queryByText(/No model selected/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Run' }));
    const gated = await screen.findByTestId('gated-pane');
    expect(gated).toHaveTextContent('Run is not available yet');
    expect(gated).toHaveTextContent('Not available yet');
    expect(gated).toHaveTextContent(/no dev-server or preview proxy/i);
    expect(screen.queryByText('No dev server running')).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Session' }));
    expect(await screen.findByText(/No model selected/)).toBeInTheDocument();
  });

  it('keeps local pane state across tab switches', async () => {
    const { user } = renderWithStore(<RightDrawer />, { store: setup().store });
    await screen.findByText('src/one.ts', undefined, { timeout: 5000 });
    await user.click(screen.getByRole('radio', { name: 'Last turn' }));
    expect(screen.getByRole('radio', { name: 'Last turn' })).toBeChecked();
    await user.click(screen.getByRole('tab', { name: 'Run' }));
    await user.click(screen.getByRole('tab', { name: 'Review' }));
    expect(screen.getByRole('radio', { name: 'Last turn' })).toBeChecked();
  });

  it('shows no placeholder skeleton while the change list resolves', async () => {
    let release: (v: unknown) => void = () => {};
    const pending = new Promise(resolve => { release = resolve; });
    const h = setup(() => pending);
    h.store.getState().setChanges(h.list[0]!.tabId, []);
    renderWithStore(<RightDrawer />, { store: h.store });
    await screen.findByRole('complementary', { name: 'Inspector' });
    expect(screen.queryByText('Loading changes')).toBeNull();
    expect(document.querySelector('[data-skeleton-row]')).toBeNull();
    release(h.list);
    await waitFor(() => expect(screen.getByText('src/one.ts')).toBeInTheDocument());
  });

  it('shows an error with Retry when the change list command fails', async () => {
    let fail = true;
    const h = setup(() => (fail ? Promise.reject({ kind: 'Internal', message: 'boom' }) : h.list));
    h.store.getState().setChanges(h.list[0]!.tabId, []);
    const { user } = renderWithStore(<RightDrawer />, { store: h.store });
    expect(await screen.findByText('Could not load changes for this tab.')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByText('src/one.ts')).toBeInTheDocument());
    expect(h.calls.filter(c => c.cmd === 'list_changes').length).toBeGreaterThanOrEqual(2);
  });
});
