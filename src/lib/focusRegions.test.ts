import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusPaneFirst } from './focusRegions';

function stubRafSync() {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
}

describe('focusPaneFirst', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('focuses the first control when the pane mounts on a later retry', () => {
    vi.useFakeTimers();
    stubRafSync();
    focusPaneFirst('files');

    const pane = document.createElement('div');
    pane.dataset.pane = 'files';
    const first = document.createElement('button');
    first.dataset.paneFirst = '';
    pane.append(first);
    document.body.append(pane);
    vi.advanceTimersByTime(25);

    expect(document.activeElement).toBe(first);
  });

  it('stops retrying without throwing when the document is torn down', () => {
    vi.useFakeTimers();
    stubRafSync();
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    focusPaneFirst('files');
    expect(timeout).toHaveBeenCalledTimes(1);

    vi.stubGlobal('document', undefined);
    expect(() => vi.advanceTimersByTime(100)).not.toThrow();
    expect(timeout).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('is a no-op without a document', () => {
    vi.stubGlobal('document', undefined);
    expect(() => focusPaneFirst('threads')).not.toThrow();
    vi.unstubAllGlobals();
  });
});
