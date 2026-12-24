import { act, fireEvent, screen, within } from '@testing-library/react';
import { buildCommands } from '../../lib/commands';
import { CommandsProvider } from '../../lib/CommandsContext';
import { DISPLAY_TITLE_MAX } from '../../lib/sessionTitle';
import { createAppStore } from '../../store/createAppStore';
import { mockBackend } from '../../test/ipc';
import { renderWithStore } from '../../test/render';
import { TitleBar } from './TitleBar';

function setup(mac = false) {
  mockBackend();
  const store = createAppStore();
  store.getState().addTab({ title: 'alpha' });
  store.getState().addTab({ title: 'beta', isWorktree: true, worktreeBranch: 'feat/x' });
  const r = renderWithStore(
    <CommandsProvider commands={buildCommands({ store })}>
      <TitleBar mac={mac} />
    </CommandsProvider>,
    { store },
  );
  return { ...r, store, bar: screen.getByTestId('titlebar') };
}

describe('TitleBar', () => {
  it('drag region on the bar, the empty strip and the tab-strip background only', () => {
    const { bar } = setup();
    expect(bar).toHaveAttribute('data-tauri-drag-region');
    expect(screen.getByTestId('drag-fill')).toHaveAttribute('data-tauri-drag-region');
    expect(screen.getByRole('tablist', { name: 'Project tabs' })).toHaveAttribute('data-tauri-drag-region');
    const interactive = [
      ...screen.getAllByRole('tab'),
      ...screen.getAllByRole('menuitem'),
      ...within(screen.getByRole('group', { name: 'Window' })).getAllByRole('button'),
      bar.querySelector('[data-slot="voice-pill"]')!,
      screen.getByRole('img', { name: 'Slate' }),
    ];
    for (const el of interactive) {
      expect(el.hasAttribute('data-tauri-drag-region'), el.outerHTML.slice(0, 80)).toBe(false);
      for (const child of el.querySelectorAll('*')) expect(child.hasAttribute('data-tauri-drag-region')).toBe(false);
    }
    // The monogram is static brand metadata; File stays reachable through its text menu.
    expect(screen.queryByRole('button', { name: 'Slate menu' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'File' })).toBeInTheDocument();
  });

  it('three window controls on Windows/Linux, none on macOS', () => {
    const { unmount } = setup(false);
    const group = screen.getByRole('group', { name: 'Window' });
    expect(within(group).getAllByRole('button').map(b => b.getAttribute('aria-label'))).toEqual(['Minimize', 'Maximize', 'Close']);
    unmount();
    setup(true);
    expect(screen.queryByRole('group', { name: 'Window' })).toBeNull();
  });

  it('window controls call the Tauri window API', async () => {
    const calls = mockBackend({ 'plugin:window|minimize': () => null, 'plugin:window|is_maximized': () => false, 'plugin:window|toggle_maximize': () => null, 'plugin:window|close': () => null, 'plugin:event|listen': () => 1 });
    const store = createAppStore();
    store.getState().addTab();
    const { user } = renderWithStore(<CommandsProvider commands={[]}><TitleBar mac={false} /></CommandsProvider>, { store });
    await user.click(screen.getByRole('button', { name: 'Minimize' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await vi.waitFor(() => expect(calls.map(c => c.cmd)).toEqual(expect.arrayContaining(['plugin:window|minimize', 'plugin:window|close'])));
  });

  it('renders one tab per project tab with the worktree badge', () => {
    setup();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map(t => t.textContent)).toEqual(['alpha', 'betafeat/x']);
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
  });

  it('normalizes single-line tab titles, keeps full tooltips and shrinks the worktree badge safely', () => {
    mockBackend();
    const store = createAppStore();
    store.getState().addTab({ title: '  Project\nAlpha  ', workspaceRoot: '/repo/a' });
    store.getState().addTab({ title: '   ', workspaceRoot: '/repo/b' });
    const longTitle = 'x'.repeat(DISPLAY_TITLE_MAX + 20);
    store.getState().addTab({ title: longTitle, isWorktree: true, worktreeBranch: 'feature/a-very-long-branch-name' });
    renderWithStore(
      <CommandsProvider commands={buildCommands({ store })}>
        <TitleBar mac={false} />
      </CommandsProvider>,
      { store },
    );
    const alpha = screen.getByRole('tab', { name: 'Project Alpha' });
    expect(alpha).toHaveAttribute('title', 'Project Alpha — /repo/a');
    expect(screen.getByRole('tab', { name: 'New project' })).toHaveAttribute('title', 'New project — /repo/b');

    const longTab = screen.getByRole('tab', { name: /^x{20}/ });
    expect(longTab).toHaveAttribute('title', longTitle);
    expect(Array.from(longTab.querySelector('[class*="title"]')!.textContent ?? '')).toHaveLength(DISPLAY_TITLE_MAX);
    const branch = longTab.querySelector('[class*="wtBranch"]')!;
    expect(branch.textContent?.endsWith('…')).toBe(true);
    expect(branch.parentElement).toHaveAttribute('title', 'feature/a-very-long-branch-name');
  });

  it('title menus use a ~50ms safe-corridor hover intent instead of diagonal-exit closing', () => {
    vi.useFakeTimers();
    try {
      setup();
      const file = screen.getByRole('menuitem', { name: 'File' });
      fireEvent.pointerEnter(file, { pointerType: 'mouse', clientX: 10, clientY: 10 });
      act(() => { vi.advanceTimersByTime(49); });
      expect(screen.queryByRole('menu')).toBeNull();
      act(() => { vi.advanceTimersByTime(1); });
      expect(screen.getByRole('menuitem', { name: /New project tab/ })).toBeInTheDocument();

      // Diagonal move from the trigger into the menu content stays inside the corridor.
      const content = document.querySelector<HTMLElement>('[role="menu"]')!;
      vi.spyOn(content, 'getBoundingClientRect').mockReturnValue({
        x: 10, y: 44, left: 10, top: 44, right: 210, bottom: 194, width: 200, height: 150, toJSON: () => ({}),
      });
      fireEvent.pointerLeave(file, { pointerType: 'mouse', clientX: 10, clientY: 40 });
      fireEvent.pointerMove(document.body, { pointerType: 'mouse', clientX: 15, clientY: 60 });
      act(() => { vi.advanceTimersByTime(120); });
      expect(screen.getByRole('menuitem', { name: /New project tab/ })).toBeInTheDocument();

      // Leaving the corridor schedules the close intent (~50ms).
      fireEvent.pointerMove(document.body, { pointerType: 'mouse', clientX: 500, clientY: 500 });
      act(() => { vi.advanceTimersByTime(49); });
      expect(screen.queryByRole('menu')).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(1); });
      expect(screen.queryByRole('menu')).toBeNull();

      // Hover-switching to another top-level menu waits for the intent delay too.
      fireEvent.pointerEnter(file, { pointerType: 'mouse', clientX: 10, clientY: 10 });
      act(() => { vi.advanceTimersByTime(50); });
      const view = screen.getByRole('menuitem', { name: 'View' });
      fireEvent.pointerLeave(file, { pointerType: 'mouse', clientX: 10, clientY: 10 });
      fireEvent.pointerEnter(view, { pointerType: 'mouse', clientX: 80, clientY: 10 });
      act(() => { vi.advanceTimersByTime(49); });
      expect(screen.getByRole('menuitem', { name: /New project tab/ })).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(1); });
      expect(screen.getByRole('menuitem', { name: /Toggle inspector/ })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('A11Y-9: the tab strip owns tabs only; the close affordance is pointer-only', () => {
    const { store } = setup();
    const strip = screen.getByRole('tablist', { name: 'Project tabs' });
    // axe's aria-required-children: a tablist may own only tabs, so the close glyph is not a
    // button; Delete on a focused tab and the app context menu are the keyboard paths.
    expect(within(strip).queryAllByRole('button')).toEqual([]);
    const close = screen.getByRole('tab', { name: 'alpha' }).parentElement!.querySelector<HTMLElement>('[aria-hidden="true"]')!;
    fireEvent.click(close);
    expect(store.getState().tabs.map(t => t.title)).toEqual(['beta']);
  });

  it('middle-click closes a tab', () => {
    const { store } = setup();
    const alpha = screen.getByRole('tab', { name: 'alpha' }).parentElement!;
    fireEvent(alpha, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(store.getState().tabs.map(t => t.title)).toEqual(['beta']);
  });

  it('←/→ moves between tabs (roving tabindex) and activates them', async () => {
    const { store, user } = setup();
    screen.getByRole('tab', { name: /beta/ }).focus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'alpha' })).toHaveFocus();
    expect(store.getState().tabs.find(t => t.id === store.getState().activeTabId)?.title).toBe('alpha');
    expect(screen.getByRole('tab', { name: 'alpha' })).toHaveAttribute('tabindex', '0');
  });

  it('A11Y-5: menubar items are menuitems; ←/→ moves between open menus', async () => {
    const { user } = setup();
    const file = screen.getByRole('menuitem', { name: 'File' });
    file.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /New project tab/ })).toBeInTheDocument();
    await user.keyboard('{ArrowRight}');
    expect(await screen.findByRole('menuitem', { name: /Toggle inspector/ })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /New project tab/ })).toBeNull();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
