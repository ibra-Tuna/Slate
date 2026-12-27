import { act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mockBackend } from '../../test/ipc';
import { renderWithStore, screen, waitFor } from '../../test/render';
import { createAppStore } from '../../store/createAppStore';
import type { CheckpointRecord } from '../../shared/bindings';
import { HistoryPane } from './HistoryPane';

const cp = (id: string, label: string, isPreRestore = false): CheckpointRecord => ({ id, tabId: 't1', commitSha: id, treeSha: id, refName: `r/${id}`, createdAt: '2026-12-12T10:00:00Z', label, isPreRestore });

function setup(opts: { isRepo?: boolean; confirm?: boolean; listError?: unknown } = {}) {
  const store = createAppStore({ state: { requestConfirm: async () => opts.confirm ?? true } });
  store.getState().addTab({ id: 't1', title: 'T', workspaceRoot: '/x' } as never);
  const calls = mockBackend({
    git_status: () => ({ isRepo: opts.isRepo ?? true, branch: 'main', changedFiles: [] }),
    list_checkpoints: () => { if (opts.listError) throw opts.listError; return [cp('a', 'before agent run'), cp('b', 'pre-restore', true)]; },
    create_checkpoint: a => cp('n', String(a.label)),
    restore_checkpoint: () => cp('safety', 'pre-restore', true),
    list_changes: () => [],
  });
  return { store, calls };
}

describe('HistoryPane (CP-1)', () => {
  it('renders the checkpoint list without placeholder rows', async () => {
    const store = createAppStore();
    store.getState().addTab({ id: 't1', title: 'T', workspaceRoot: '/x' } as never);
    let release!: (list: CheckpointRecord[]) => void;
    mockBackend({
      git_status: () => ({ isRepo: true, branch: 'main', changedFiles: [] }),
      list_checkpoints: () => new Promise<CheckpointRecord[]>(resolve => { release = resolve; }),
    });
    renderWithStore(<HistoryPane />, { store });
    expect(screen.queryByRole('status', { name: /Loading checkpoints/ })).toBeNull();
    await waitFor(() => expect(release).toBeTypeOf('function'));
    await act(async () => { release([cp('a', 'before agent run')]); await Promise.resolve(); });
    const list = await screen.findByRole('list', { name: 'Checkpoints' });
    expect(list).toHaveTextContent('before agent run');
  });

  it('lists checkpoints with the safety badge', async () => {
    const { store } = setup();
    renderWithStore(<HistoryPane />, { store });
    expect(await screen.findByText('before agent run')).toBeTruthy();
    expect(screen.getByText('Safety copy')).toBeTruthy();
  });

  it('restore confirms, restores, and Undo restores the safety checkpoint', async () => {
    const { store, calls } = setup();
    const { user } = renderWithStore(<HistoryPane />, { store });
    await user.click(await screen.findByRole('button', { name: 'Restore before agent run' }));
    await waitFor(() => expect(calls.find(c => c.cmd === 'restore_checkpoint')?.args).toMatchObject({ checkpointId: 'a' }));
    const toast = store.getState().toasts.find(t => t.action?.label === 'Undo');
    expect(toast).toBeTruthy();
    toast!.action!.run();
    await waitFor(() => expect(calls.filter(c => c.cmd === 'restore_checkpoint').map(c => c.args.checkpointId)).toEqual(['a', 'safety']));
  });

  it('declining the confirm restores nothing', async () => {
    const { store, calls } = setup({ confirm: false });
    const { user } = renderWithStore(<HistoryPane />, { store });
    await user.click(await screen.findByRole('button', { name: 'Restore before agent run' }));
    expect(calls.some(c => c.cmd === 'restore_checkpoint')).toBe(false);
  });

  it('shows the non-Git note', async () => {
    const { store } = setup({ isRepo: false });
    renderWithStore(<HistoryPane />, { store });
    expect(await screen.findByRole('note')).toBeTruthy();
  });

  it('explains NotAGitRepo in plain words', async () => {
    const { store } = setup({ listError: { kind: 'NotAGitRepo', message: 'x' } });
    renderWithStore(<HistoryPane />, { store });
    expect((await screen.findByRole('alert')).textContent).toMatch(/not a Git repository/);
  });

  it('Save checkpoint calls create_checkpoint', async () => {
    const { store, calls } = setup();
    const { user } = renderWithStore(<HistoryPane />, { store });
    await user.click(await screen.findByRole('button', { name: /Save checkpoint/ }));
    await waitFor(() => expect(calls.some(c => c.cmd === 'create_checkpoint')).toBe(true));
  });

  it('a fast tab switch ignores the previous tab response', async () => {
    const store = createAppStore();
    store.getState().addTab({ id: 't1', title: 'One', workspaceRoot: '/one' } as never);
    store.getState().addTab({ id: 't2', title: 'Two', workspaceRoot: '/two' } as never);
    store.getState().setActiveTab('t1');
    let releaseFirst!: (list: CheckpointRecord[]) => void;
    mockBackend({
      git_status: () => ({ isRepo: true, branch: 'main', changedFiles: [] }),
      list_checkpoints: a => (a.tabId === 't1'
        ? new Promise<CheckpointRecord[]>(resolve => { releaseFirst = resolve; })
        : [cp('b', 'second tab checkpoint')]),
    });
    renderWithStore(<HistoryPane />, { store });
    await waitFor(() => expect(releaseFirst).toBeTypeOf('function'));
    act(() => store.getState().setActiveTab('t2'));
    expect(await screen.findByText('second tab checkpoint')).toBeInTheDocument();
    await act(async () => { releaseFirst([cp('a', 'old tab checkpoint')]); await Promise.resolve(); });
    expect(screen.queryByText('old tab checkpoint')).toBeNull();
    expect(screen.getByText('second tab checkpoint')).toBeInTheDocument();
  });
});
