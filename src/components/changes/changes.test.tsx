import { describe, expect, it } from 'vitest';
import { mockBackend } from '../../test/ipc';
import { renderWithStore, screen, waitFor, within } from '../../test/render';
import { createAppStore } from '../../store/createAppStore';
import type { FileChangeRecord } from '../../shared/bindings';
import { InlineDiff } from '../chat/InlineDiff';
import { SessionChanges } from './SessionChanges';

const rec = (id: string): FileChangeRecord => ({
  id, tabId: 't1', conversationId: 'c1', filePath: `src/${id}.ts`, snapshotPath: 's', preEditHash: 'h', timestamp: '2026-12-12T10:00:00Z',
  hunks: [
    { oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: [{ kind: 'remove', text: 'a' }, { kind: 'add', text: 'b' }, { kind: 'add', text: 'c' }] },
    { oldStart: 9, oldLines: 1, newStart: 10, newLines: 1, lines: [{ kind: 'context', text: 'x' }, { kind: 'add', text: 'y' }] },
  ],
});

function setup(confirm = true) {
  const store = createAppStore({ state: { requestConfirm: async () => confirm } });
  const tabId = store.getState().addTab({ id: 't1', title: 'T' } as never);
  const cid = store.getState().ensureConversation(tabId);
  const list = [rec('one'), rec('two')].map(r => ({ ...r, tabId, conversationId: cid }));
  store.getState().setChanges(tabId, list);
  const calls = mockBackend({ list_changes: () => list, revert_file: () => null, revert_hunk: () => null, revert_session: () => null, create_checkpoint: () => ({ id: 'z' }) });
  return { store, calls, tabId, cid };
}

describe('SessionChanges (CHG-1)', () => {
  it('hunk Revert calls revert_hunk with the index, file Revert calls revert_file', async () => {
    const { calls, user, tabId } = (() => { const h = setup(); const r = renderWithStore(<SessionChanges />, { store: h.store }); return { ...h, user: r.user }; })();
    const one = screen.getByRole('article', { name: 'src/one.ts' });
    await user.click(within(one).getByRole('button', { name: 'Revert hunk 2' }));
    await waitFor(() => expect(calls.find(c => c.cmd === 'revert_hunk')?.args).toMatchObject({ tabId, changeId: 'one', hunkIndex: 1 }));
    await user.click(within(one).getByRole('button', { name: 'Revert src/one.ts' }));
    await waitFor(() => expect(calls.find(c => c.cmd === 'revert_file')?.args).toMatchObject({ changeId: 'one' }));
  });

  it('Revert all asks first and calls revert_session; declining does nothing', async () => {
    const no = setup(false);
    const r1 = renderWithStore(<SessionChanges />, { store: no.store });
    await r1.user.click(screen.getByRole('button', { name: 'Revert all' }));
    await new Promise(r => setTimeout(r, 20));
    expect(no.calls.some(c => c.cmd === 'revert_session')).toBe(false);
    r1.unmount();
    const yes = setup(true);
    const r2 = renderWithStore(<SessionChanges />, { store: yes.store });
    await r2.user.click(screen.getByRole('button', { name: 'Revert all' }));
    await waitFor(() => expect(yes.calls.find(c => c.cmd === 'revert_session')?.args).toMatchObject({ conversationId: yes.cid }));
    expect(yes.calls.map(c => c.cmd).filter(c => c === 'create_checkpoint' || c === 'revert_session')).toEqual(['create_checkpoint', 'revert_session']);
  });

  it('Revert all aborts when the safety checkpoint cannot be saved', async () => {
    const store = createAppStore({ state: { requestConfirm: async () => true } });
    const tabId = store.getState().addTab({ id: 't1', title: 'T' } as never);
    const cid = store.getState().ensureConversation(tabId);
    const list = [rec('one')].map(r => ({ ...r, tabId, conversationId: cid }));
    store.getState().setChanges(tabId, list);
    const calls = mockBackend({
      list_changes: () => list,
      create_checkpoint: () => Promise.reject({ kind: 'Io', message: 'disk full' }),
      revert_session: () => null,
    });
    const { user } = renderWithStore(<SessionChanges />, { store });
    await user.click(screen.getByRole('button', { name: 'Revert all' }));
    await waitFor(() => expect(store.getState().toasts.some(t => t.tone === 'danger')).toBe(true));
    expect(store.getState().toasts[0]?.message).toMatch(/safety checkpoint/i);
    expect(calls.some(c => c.cmd === 'revert_session')).toBe(false);
  });

  it('unified/split toggle is kept in the store', async () => {
    const h = setup();
    const { user } = renderWithStore(<SessionChanges />, { store: h.store });
    await user.click(screen.getByRole('radio', { name: 'Split' }));
    expect(h.store.getState().diffMode).toBe('split');
    expect(screen.getAllByRole('table', { name: 'Side by side diff' }).length).toBeGreaterThan(0);
  });
});

describe('Review footer', () => {
  it('Approve shows the approved status chip and disables itself', async () => {
    const h = setup();
    const { user } = renderWithStore(<SessionChanges />, { store: h.store });
    await user.click(screen.getByRole('button', { name: 'Mark as reviewed' }));
    expect(screen.getByRole('status')).toHaveTextContent('Reviewed · 2 files');
    expect(screen.getByRole('button', { name: 'Mark as reviewed' })).toBeDisabled();
  });
});

describe('InlineDiff', () => {
  it('shows path, +/- counts, hunk count, Revert and Open in Changes', async () => {
    const h = setup();
    const r = rec('one');
    const { user } = renderWithStore(<InlineDiff changeId="one" filePath={r.filePath} hunks={r.hunks} />, { store: h.store });
    const box = screen.getByTestId('inline-diff');
    expect(box).toHaveTextContent('src/one.ts');
    expect(box).toHaveTextContent('+3');
    expect(box).toHaveTextContent('−1');
    expect(box).toHaveTextContent('2 hunks');
    await user.click(screen.getByRole('button', { name: 'Open in Review' }));
    expect(h.store.getState().tabs[0]!.rightDrawerTab).toBe('changes');
    await user.click(screen.getByRole('button', { name: 'Revert' }));
    await waitFor(() => expect(h.calls.some(c => c.cmd === 'revert_file')).toBe(true));
  });
});
