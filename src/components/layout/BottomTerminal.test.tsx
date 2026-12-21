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

  it('uses the authored chevron-toggle state icon while keeping the toggle controls', async () => {
    const { user, container } = renderWithStore(<BottomTerminal />, { store: setup(null) });
    const term = container.querySelector('section[aria-label="Terminal"]')!;
    expect(term).toHaveAttribute('data-open');
    const mainToggle = screen.getByRole('button', { name: /TERMINAL/ });
    expect(mainToggle).toHaveAttribute('aria-expanded', 'true');
    const collapse = screen.getByRole('button', { name: 'Collapse terminal' });
    expect(collapse).toHaveAttribute('aria-keyshortcuts', expect.stringContaining('J'));
    const icon = collapse.querySelector('svg.si-chevron-toggle')!;
    expect(icon).toHaveAttribute('data-icon', 'chevron-toggle');
    expect(icon).toHaveAttribute('data-state', 'expanded');

    await user.click(collapse);
    expect(mainToggle).toHaveAttribute('aria-expanded', 'false');
    expect(term).not.toHaveAttribute('data-open');
    expect(term).toHaveAttribute('data-closing');
    const expand = screen.getByRole('button', { name: 'Expand terminal' });
    expect(expand.querySelector('svg.si-chevron-toggle')).toHaveAttribute('data-state', 'collapsed');
  });
});
