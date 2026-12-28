import { describe, expect, it } from 'vitest';
import pkg from '../../../package.json';
import { mockBackend } from '../../test/ipc';
import { renderWithStore, screen, waitFor } from '../../test/render';
import { createAppStore } from '../../store/createAppStore';
import { forgetRecentProject, rememberProject } from '../../lib/recentProjects';
import { WorkspaceStrip } from './WorkspaceStrip';

function setup(handlers: Parameters<typeof mockBackend>[0] = {}) {
  const calls = mockBackend({
    git_status: () => ({ isRepo: true, branch: 'main', changedFiles: [] }),
    open_workspace_tab: args => ({
      id: 'tab-opened', title: 'other', workspaceRoot: String(args.path),
      isWorktree: false, worktreeBranch: null, activeConversationId: null, openFilePath: null,
      rightDrawerTab: 'changes', bottomTerminalOpen: false,
    }),
    home_folder: () => 'C:\\Users\\dev',
    ...handlers,
  });
  const store = createAppStore();
  store.getState().addTab({ title: 'Demo', workspaceRoot: '/work/demo' });
  return { calls, store };
}

describe('WorkspaceStrip + project picker', () => {
  it('shows version, branch and workspace path; opens the searchable project picker', async () => {
    localStorage.clear();
    rememberProject('/work/recent-one');
    rememberProject('/work/recent-two');
    const { store } = setup();
    const { user } = renderWithStore(<WorkspaceStrip />, { store });
    const strip = screen.getByTestId('workspace-strip');
    expect(strip).toHaveTextContent(`Slate v${pkg.version}`);
    expect(strip).toHaveTextContent('/work/demo');
    await waitFor(() => expect(strip).toHaveTextContent('main'));

    await user.click(strip);
    const dialog = await screen.findByRole('dialog', { name: 'Projects' });
    expect(dialog).toBeInTheDocument();
    const search = screen.getByRole('textbox', { name: 'Search projects' });
    expect(search).toHaveFocus();
    expect(screen.getByRole('button', { name: /recent-one/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /recent-two/ })).toBeInTheDocument();
    await user.type(search, 'two');
    expect(screen.queryByRole('button', { name: /recent-one/ })).toBeNull();
    expect(screen.getByRole('button', { name: /recent-two/ })).toBeInTheDocument();
    forgetRecentProject('/work/recent-one');
    forgetRecentProject('/work/recent-two');
  });

  it('opens a recent folder and switches between open projects', async () => {
    localStorage.clear();
    rememberProject('/work/recent-one');
    const { calls, store } = setup();
    const second = store.getState().addTab({ title: 'Second', workspaceRoot: '/work/second' });
    // addTab makes the new tab active; select the first tab again.
    store.getState().setActiveTab(store.getState().tabs[0]!.id);
    const { user } = renderWithStore(<WorkspaceStrip />, { store });
    await user.click(screen.getByTestId('workspace-strip'));
    const recent = await screen.findByRole('button', { name: /recent-one/ });
    await user.click(recent);
    await waitFor(() => expect(calls.some(c => c.cmd === 'open_workspace_tab' && c.args.path === '/work/recent-one')).toBe(true));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Projects' })).toBeNull());
    expect(store.getState().tabs.some(t => t.workspaceRoot === '/work/recent-one')).toBe(true);

    await user.click(screen.getByTestId('workspace-strip'));
    await user.click(await screen.findByRole('button', { name: /Second/ }));
    expect(store.getState().activeTabId).toBe(second);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Projects' })).toBeNull());
    forgetRecentProject('/work/recent-one');
  });

  it('hides the branch when the folder is not a git repository', async () => {
    localStorage.clear();
    const { store } = setup({ git_status: () => ({ isRepo: false, branch: '', changedFiles: [] }) });
    renderWithStore(<WorkspaceStrip />, { store });
    const strip = screen.getByTestId('workspace-strip');
    await waitFor(() => expect(strip).toHaveTextContent('/work/demo'));
    expect(strip).not.toHaveTextContent('main');
  });
});
