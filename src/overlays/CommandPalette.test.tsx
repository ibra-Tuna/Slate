import { act, screen } from '@testing-library/react';
import { buildCommands } from '../lib/commands';
import { CommandsProvider } from '../lib/CommandsContext';
import { createAppStore } from '../store/createAppStore';
import { inspectorVisible } from '../store/slices/layout';
import { renderWithStore } from '../test/render';
import { CommandPalette, rankCommands } from './CommandPalette';

function setup() {
  const store = createAppStore();
  store.getState().addTab();
  const commands = buildCommands({ store });
  const r = renderWithStore(<CommandsProvider commands={commands}><button>opener</button><CommandPalette /></CommandsProvider>, { store });
  return { ...r, store, commands };
}

describe('CommandPalette', () => {
  it('A11Y-1: the input has focus synchronously on every open', () => {
    const { store } = setup();
    for (let i = 0; i < 5; i++) {
      act(() => store.getState().setPaletteOpen(true));
      expect(screen.getByRole('combobox', { name: 'Search commands' })).toHaveFocus();
      act(() => store.getState().setPaletteOpen(false));
    }
  });

  it('A11Y-4: arrows move aria-activedescendant and scroll the option into view', async () => {
    const { store, user } = setup();
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView');
    act(() => store.getState().setPaletteOpen(true));
    const input = screen.getByRole('combobox');
    const first = input.getAttribute('aria-activedescendant');
    await user.keyboard('{ArrowDown}{ArrowDown}');
    const active = input.getAttribute('aria-activedescendant')!;
    expect(active).not.toBe(first);
    const option = document.getElementById(active)!;
    expect(option).toHaveAttribute('aria-selected', 'true');
    expect(spy.mock.contexts.at(-1)).toBe(option);
    expect(spy).toHaveBeenLastCalledWith({ block: 'nearest' });
    await user.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}');
    expect(document.getElementById(input.getAttribute('aria-activedescendant')!)).toHaveAttribute('aria-selected', 'true');
  });

  it('filters fuzzily, Enter runs the command and closes; Esc closes and returns focus', async () => {
    const { store, user } = setup();
    const opener = screen.getByText('opener');
    opener.focus();
    act(() => store.getState().setPaletteOpen(true));
    await user.keyboard('tgl insp');
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('Toggle inspector');
    await user.keyboard('{Enter}');
    expect(store.getState().paletteOpen).toBe(false);
    expect(inspectorVisible(store.getState())).toBe(true);
    expect(store.getState().recentCommands[0]).toBe('view.inspector');
    act(() => store.getState().setPaletteOpen(true));
    await user.keyboard('{Escape}');
    expect(store.getState().paletteOpen).toBe(false);
    expect(opener).toHaveFocus();
  });

  it('puts recent commands first when the query is empty', () => {
    const { commands } = setup();
    const rows = rankCommands(commands, '', ['view.terminal']);
    expect(rows[0]).toMatchObject({ group: 'Recent', cmd: { id: 'view.terminal' } });
  });
});
