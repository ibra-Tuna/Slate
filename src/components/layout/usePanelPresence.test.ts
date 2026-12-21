import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PANEL_SETTLE_MS, usePanelPresence } from './usePanelPresence';

let nextFrameId = 1;
let frames = new Map<number, FrameRequestCallback>();

function stubFrames() {
  frames = new Map();
  nextFrameId = 1;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
    const id = nextFrameId++;
    frames.set(id, cb);
    return id;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => { frames.delete(id); });
}

function runFrame() {
  act(() => {
    const pending = [...frames.values()];
    frames.clear();
    for (const cb of pending) cb(16);
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete document.documentElement.dataset.motion;
});

describe('usePanelPresence', () => {
  it('stages docked opens, eases closes and settles with matching attributes', () => {
    stubFrames();
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ open }) => usePanelPresence(open, true), { initialProps: { open: false } });
    expect(result.current).toEqual({ phase: 'closed', mounted: false, open: false, closing: false });

    rerender({ open: true });
    expect(result.current).toEqual({ phase: 'opening', mounted: true, open: false, closing: false });
    runFrame();
    expect(result.current.phase).toBe('opening');
    runFrame();
    expect(result.current).toEqual({ phase: 'open', mounted: true, open: true, closing: false });

    rerender({ open: false });
    expect(result.current).toEqual({ phase: 'closing', mounted: true, open: false, closing: true });
    act(() => { vi.advanceTimersByTime(PANEL_SETTLE_MS - 1); });
    expect(result.current.phase).toBe('closing');
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toEqual({ phase: 'closed', mounted: false, open: false, closing: false });
  });

  it('retargets a rapid close -> open from the current width without finishing the close', () => {
    stubFrames();
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ open }) => usePanelPresence(open, true), { initialProps: { open: true } });
    expect(result.current.open).toBe(true);

    rerender({ open: false });
    expect(result.current).toMatchObject({ phase: 'closing', closing: true });
    act(() => { vi.advanceTimersByTime(PANEL_SETTLE_MS / 2); });
    rerender({ open: true });
    expect(result.current).toEqual({ phase: 'open', mounted: true, open: true, closing: false });
    act(() => { vi.advanceTimersByTime(PANEL_SETTLE_MS * 2); });
    expect(result.current).toMatchObject({ phase: 'open', open: true });

    rerender({ open: false });
    act(() => { vi.advanceTimersByTime(PANEL_SETTLE_MS); });
    expect(result.current.phase).toBe('closed');
  });

  it('cancels a staged opening frame when closed immediately', () => {
    stubFrames();
    const { result, rerender } = renderHook(({ open }) => usePanelPresence(open, true), { initialProps: { open: false } });
    rerender({ open: true });
    expect(result.current.phase).toBe('opening');
    rerender({ open: false });
    expect(result.current).toEqual({ phase: 'closed', mounted: false, open: false, closing: false });
    expect(window.cancelAnimationFrame).toHaveBeenCalled();
    runFrame();
    expect(result.current.phase).toBe('closed');
  });

  it('clears pending timers on unmount', () => {
    stubFrames();
    vi.useFakeTimers();
    const clearTimeout = vi.spyOn(window, 'clearTimeout');
    const { result, rerender, unmount } = renderHook(({ open }) => usePanelPresence(open, true), { initialProps: { open: true } });
    rerender({ open: false });
    expect(result.current.phase).toBe('closing');
    unmount();
    expect(clearTimeout).toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(PANEL_SETTLE_MS * 2); });
  });

  it('opens and closes instantly under reduced motion', () => {
    document.documentElement.dataset.motion = 'reduce';
    stubFrames();
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ open }) => usePanelPresence(open, true), { initialProps: { open: false } });
    rerender({ open: true });
    expect(result.current).toEqual({ phase: 'open', mounted: true, open: true, closing: false });
    rerender({ open: false });
    expect(result.current).toEqual({ phase: 'closed', mounted: false, open: false, closing: false });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps overlay panels mounted and mirrors open directly', () => {
    const { result, rerender } = renderHook(({ open }) => usePanelPresence(open, false), { initialProps: { open: false } });
    expect(result.current).toMatchObject({ mounted: true, open: false, closing: false });
    rerender({ open: true });
    expect(result.current).toMatchObject({ mounted: true, open: true, closing: false });
    rerender({ open: false });
    expect(result.current).toMatchObject({ mounted: true, open: false, closing: false });
  });
});
