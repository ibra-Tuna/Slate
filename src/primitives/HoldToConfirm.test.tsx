import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HoldToConfirm } from './HoldToConfirm';

function setup(props: Partial<Parameters<typeof HoldToConfirm>[0]> = {}) {
  const onConfirm = vi.fn();
  const r = render(<HoldToConfirm label="Delete" successLabel="Deleted" onConfirm={onConfirm} {...props} />);
  const button = screen.getByRole('button', { name: props.label ?? 'Delete' });
  return { ...r, onConfirm, button };
}

describe('HoldToConfirm', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.documentElement.dataset.motion = 'full';
  });
  afterEach(() => {
    vi.useRealTimers();
    delete document.documentElement.dataset.motion;
  });

  it('fires once after a full hold, morphs to success in place, then confirms', () => {
    const { button, onConfirm } = setup();
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    expect(button).toHaveAttribute('data-holding');
    act(() => { vi.advanceTimersByTime(649); });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(button).toHaveAttribute('data-holding');
    act(() => { vi.advanceTimersByTime(1); });
    expect(button).not.toHaveAttribute('data-holding');
    expect(button).toHaveAttribute('data-success');
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('Deleted');
    expect(button.querySelector('svg.si-check-draw')).not.toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.pointerUp(button, { pointerId: 1 });
    act(() => { vi.advanceTimersByTime(199); });
    expect(onConfirm).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('releasing early drains back to zero and cancels', () => {
    const { button, onConfirm } = setup();
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    act(() => { vi.advanceTimersByTime(300); });
    fireEvent.pointerUp(button, { pointerId: 1 });
    expect(button).not.toHaveAttribute('data-holding');
    act(() => { vi.advanceTimersByTime(2000); });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('supports keyboard Space/Enter hold and ignores key repeat', () => {
    const { button, onConfirm } = setup();
    fireEvent.keyDown(button, { key: ' ', repeat: false });
    expect(button).toHaveAttribute('data-holding');
    fireEvent.keyDown(button, { key: ' ', repeat: true });
    act(() => { vi.advanceTimersByTime(300); });
    fireEvent.keyUp(button, { key: ' ' });
    expect(button).not.toHaveAttribute('data-holding');
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.keyDown(button, { key: 'Enter' });
    act(() => { vi.advanceTimersByTime(300); });
    fireEvent.keyUp(button, { key: 'Enter' });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.keyDown(button, { key: 'Enter' });
    act(() => { vi.advanceTimersByTime(650); });
    expect(button).toHaveAttribute('data-success');
    act(() => { vi.advanceTimersByTime(200); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('cancels on blur, pointercancel and pointerleave', () => {
    const { button, onConfirm } = setup();
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    fireEvent.blur(button);
    expect(button).not.toHaveAttribute('data-holding');
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    fireEvent.pointerCancel(button, { pointerId: 1 });
    expect(button).not.toHaveAttribute('data-holding');
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    fireEvent.pointerLeave(button, { pointerId: 1 });
    expect(button).not.toHaveAttribute('data-holding');
    act(() => { vi.advanceTimersByTime(1500); });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('ignores non-primary pointers and handles disabled', () => {
    const { button, onConfirm } = setup({ disabled: true });
    expect(button).toBeDisabled();
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    fireEvent.keyDown(button, { key: ' ' });
    act(() => { vi.advanceTimersByTime(1500); });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('confirms immediately under reduced motion (no success delay)', () => {
    document.documentElement.dataset.motion = 'reduce';
    const { button, onConfirm } = setup();
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    act(() => { vi.advanceTimersByTime(650); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('shows an in-button hold hint, supports aria-describedby, and cleans up timers on unmount', () => {
    const onConfirm = vi.fn();
    const { unmount } = render(
      <>
        <span id="hold-hint">Press and hold to delete</span>
        <HoldToConfirm label="Delete" describedBy="hold-hint" onConfirm={onConfirm} />
      </>,
    );
    const button = screen.getByRole('button', { name: 'Delete' });
    expect(button).toHaveAttribute('aria-describedby', 'hold-hint');
    expect(button).toHaveAccessibleDescription('Press and hold to delete');
    expect(screen.getByTestId('hold-hint-sweep')).toBeInTheDocument();
    expect(screen.queryByText('Hold to confirm')).not.toBeInTheDocument();
    fireEvent.pointerDown(button, { button: 0, pointerId: 1 });
    unmount();
    act(() => { vi.advanceTimersByTime(1500); });
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
