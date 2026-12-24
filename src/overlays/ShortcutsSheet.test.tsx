import { describe, expect, it } from 'vitest';
import { buildCommands } from '../lib/commands';
import { CommandsProvider } from '../lib/CommandsContext';
import { createAppStore } from '../store/createAppStore';
import { renderWithStore, screen } from '../test/render';
import { ShortcutsSheet } from './ShortcutsSheet';

function renderSheet(sendKey: 'enter' | 'ctrlEnter') {
  const store = createAppStore();
  store.getState().addTab();
  store.getState().updateSettings({ ui: { sendKey } });
  store.getState().setShortcutsOpen(true);
  return renderWithStore(
    <CommandsProvider commands={buildCommands({ store })}><ShortcutsSheet /></CommandsProvider>,
    { store },
  );
}

describe('ShortcutsSheet', () => {
  it('reflects sendKey and omits shortcuts that are not implemented', () => {
    const first = renderSheet('enter');
    const sendRow = screen.getByText('Send (queue while streaming)').parentElement!;
    const newlineRow = screen.getByText('New line').parentElement!;
    expect(sendRow.querySelector('kbd')?.textContent).toBe('Enter');
    expect(newlineRow.querySelector('kbd')?.textContent).toBe('ShiftEnter');
    expect(screen.queryByText('Edit last message')).toBeNull();
    expect(screen.queryByText('Cycle regions')).toBeNull();
    first.unmount();

    renderSheet('ctrlEnter');
    const sendCtrl = screen.getByText('Send (queue while streaming)').parentElement!;
    const newlineCtrl = screen.getByText('New line').parentElement!;
    expect(sendCtrl.querySelector('kbd')?.textContent).toMatch(/(Ctrl|⌘)Enter/);
    expect(newlineCtrl.querySelector('kbd')?.textContent).toBe('Enter');
    expect(screen.getByText('Approve focused card')).toBeInTheDocument();
  });
});
