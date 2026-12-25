import { describe, expect, it } from 'vitest';
import type { ProjectTabState } from '../../shared/bindings';
import { createAppStore } from '../../store/createAppStore';
import { mockBackend } from '../../test/ipc';
import { renderWithStore, screen, waitFor } from '../../test/render';
import { FilesPane } from './FilesPane';

const opened: ProjectTabState = {
  id: 't2', title: 'new-project', workspaceRoot: '/new/project', isWorktree: false, worktreeBranch: null,
  activeConversationId: null, openFilePath: null, rightDrawerTab: 'changes', bottomTerminalOpen: false,
};

describe('FilesPane unavailable workspace', () => {
  it('marks a missing folder and repairs the tab through locate', async () => {
    const calls = mockBackend({
      'plugin:dialog|open': () => '/new/project',
      open_workspace_tab: () => opened,
      relocate_workspace_tab: () => opened,
      close_tab: () => null,
      read_directory: () => [],
    });
    const store = createAppStore();
    const tab = store.getState().addTab({
      id: 't1', title: 'old-project', workspaceRoot: '/gone/project',
      activeConversationId: 'c1', rightDrawerTab: 'preview',
    });
    store.setState({ unavailableTabs: { t1: '/gone/project' } });
    store.getState().setDraft(tab, 'keep this draft');
    const { user } = renderWithStore(<FilesPane />, { store });

    expect(screen.getByText('Folder unavailable')).toBeInTheDocument();
    expect(screen.getByText(/\/gone\/project/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Locate folder/i }));

    await waitFor(() => expect(store.getState().tabs.map(t => t.id)).toEqual(['t2']));
    expect(store.getState().activeTabId).toBe('t2');
    expect(store.getState().unavailableTabs).toEqual({});
    expect(store.getState().tabs[0]).toMatchObject({ activeConversationId: 'c1', rightDrawerTab: 'preview' });
    expect(store.getState().composers.t2?.draft).toBe('keep this draft');
    expect(calls.some(c => c.cmd === 'close_tab' && c.args.tabId === 't1')).toBe(true);
  });
});
