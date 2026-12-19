import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '../store/createAppStore';
import { renderWithStore } from '../test/render';
import { Toaster } from './Toaster';

describe('Toaster stack', () => {
  it('collapses older toasts into a pile and expands on hover/focus', () => {
    const store = createAppStore();
    renderWithStore(<Toaster />, { store });
    act(() => {
      store.getState().pushToast({ message: 'Saved', tone: 'success', ms: 100_000 });
      store.getState().pushToast({ message: 'Failed', tone: 'danger', ms: 100_000 });
    });
    const region = document.querySelector('section[aria-label="Notifications"]') as HTMLElement;
    const status = screen.getByRole('status');
    const alert = screen.getByRole('alert');
    expect(region).toHaveAttribute('data-pile');
    expect(region).not.toHaveAttribute('data-expanded');
    expect(status).toHaveTextContent('Saved');
    expect(status).toHaveAttribute('data-collapsed');
    expect(alert).toHaveTextContent('Failed');
    expect(alert).not.toHaveAttribute('data-collapsed');
    expect(within(status).getByText('Saved').closest('[role="status"]')!.querySelector('svg.si-success')).not.toBeNull();

    fireEvent.mouseEnter(status);
    expect(region).toHaveAttribute('data-expanded');
    expect(status).not.toHaveAttribute('data-collapsed');
    fireEvent.mouseLeave(status);
    expect(region).not.toHaveAttribute('data-expanded');
    expect(status).toHaveAttribute('data-collapsed');

    const dismiss = within(status).getByRole('button', { name: 'Dismiss notification' });
    fireEvent.focus(dismiss);
    expect(region).toHaveAttribute('data-expanded');
    fireEvent.blur(dismiss, { relatedTarget: document.body });
    expect(region).not.toHaveAttribute('data-expanded');
  });

  it('dismisses synchronously and keeps action + pause behavior', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const store = createAppStore();
    renderWithStore(<Toaster />, { store });
    const run = vi.fn();
    act(() => { store.getState().pushToast({ message: 'Saved', ms: 1000 }); });
    act(() => { store.getState().pushToast({ message: 'Failed', tone: 'danger', action: { label: 'Retry', run }, ms: 100_000 }); });
    const status = screen.getByRole('status');
    fireEvent.mouseEnter(status);
    act(() => { vi.advanceTimersByTime(1500); });
    expect(screen.getByRole('status')).toBeInTheDocument();
    fireEvent.mouseLeave(status);
    fireEvent.click(within(status).getByRole('button', { name: 'Dismiss notification' }));
    expect(store.getState().toasts.find(t => t.message === 'Saved')).toBeUndefined();
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(store.getState().toasts).toHaveLength(0);
    vi.useRealTimers();
  });
});
