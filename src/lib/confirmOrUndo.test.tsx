import { act, fireEvent, screen, within } from '@testing-library/react';
import { ConfirmDialog } from '../overlays/ConfirmDialog';
import { Toaster } from '../overlays/Toaster';
import { createAppStore } from '../store/createAppStore';
import { renderWithStore } from '../test/render';
import { confirmOrUndo } from './confirmOrUndo';

const action = () => ({ title: 'Delete “Draft”?', verb: 'Delete', doneMessage: 'Thread deleted', run: vi.fn(), undo: vi.fn() });

describe('confirmOrUndo (CHAT-13)', () => {
  it('asks through the danger dialog when ui.confirmDestructive is on', async () => {
    const store = createAppStore();
    const { user } = renderWithStore(<><ConfirmDialog /><Toaster /></>, { store });
    const a = action();
    let done!: Promise<boolean>;
    act(() => { done = confirmOrUndo(store, a); });
    expect(screen.getByRole('dialog', { name: 'Delete “Draft”?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await expect(done).resolves.toBe(true);
    expect(a.run).toHaveBeenCalledTimes(1);
  });

  it('Cancel / Esc does nothing', async () => {
    const store = createAppStore();
    const { user } = renderWithStore(<ConfirmDialog />, { store });
    const a = action();
    let done!: Promise<boolean>;
    act(() => { done = confirmOrUndo(store, a); });
    await user.keyboard('{Escape}');
    await expect(done).resolves.toBe(false);
    expect(a.run).not.toHaveBeenCalled();
  });

  it('acts at once with an Undo toast when the setting is off', async () => {
    const store = createAppStore();
    store.getState().updateSettings({ ui: { confirmDestructive: false } });
    const { user } = renderWithStore(<Toaster />, { store });
    const a = action();
    await act(() => confirmOrUndo(store, a));
    expect(a.run).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('Thread deleted');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(a.undo).toHaveBeenCalledTimes(1);
    expect(store.getState().toasts).toHaveLength(0);
  });

  it('irreversible Delete without undo defaults to press-and-hold', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const store = createAppStore();
      renderWithStore(<ConfirmDialog />, { store });
      const a = { title: 'Delete “Draft”?', verb: 'Delete', doneMessage: 'Thread deleted', run: vi.fn() };
      let done!: Promise<boolean>;
      act(() => { done = confirmOrUndo(store, a); });
      const dialog = await screen.findByRole('dialog', { name: 'Delete “Draft”?' });
      const button = within(dialog).getByRole('button', { name: 'Delete' });
      expect(button).toHaveAttribute('aria-describedby', 'confirm-hold-hint');
      expect(button).toHaveAccessibleDescription('Hold to confirm');
      expect(screen.getByText('Hold to confirm')).toBeInTheDocument();

      fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
      act(() => { vi.advanceTimersByTime(650); });
      expect(button).toHaveAttribute('data-success');
      expect(button).toHaveTextContent('Deleted');
      fireEvent.pointerUp(button, { pointerId: 1 });
      act(() => { vi.advanceTimersByTime(200); });
      await expect(done).resolves.toBe(true);
      expect(a.run).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
