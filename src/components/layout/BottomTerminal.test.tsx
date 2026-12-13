import { afterEach, describe, expect, it } from 'vitest';
import { createAppStore } from '../../store/createAppStore';
import { mockBackend } from '../../test/ipc';
import { renderWithStore, screen } from '../../test/render';
import { forgetTab, setStatus } from '../terminal/sessions';
import { BottomTerminal } from './BottomTerminal';

afterEach(() => forgetTab('t1'));

function setup(workspaceRoot: string | null) {
  mockBackend({ kill_terminal: () => null, spawn_terminal: () => Promise.resolve(null) });
  const store = createAppStore();
  store.getState().addTab({ id: 't1', title: 'T', workspaceRoot } as never);
  store.getState().updateSettings({ ui: { terminalOpen: true } });
  return store;
}

describe('bottom terminal states', () => {
  it('asks for a folder when the tab has no root', async () => {
    renderWithStore(<BottomTerminal />, { store: setup(null) });
    expect(await screen.findByText('Open a folder to start a terminal')).toBeInTheDocument();
  });

  it('shows a failed PTY as an alert with the reason and a Retry', async () => {
    const store = setup('/work/demo');
    setStatus('t1', { state: 'error', message: 'PTY unavailable on this build' });
    renderWithStore(<BottomTerminal />, { store });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('PTY unavailable on this build');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByText('— failed to start')).toBeInTheDocument();
  });
});
