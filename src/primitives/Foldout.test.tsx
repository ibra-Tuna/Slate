import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Foldout } from './Foldout';

function Harness({ open }: { open: boolean }) {
  return (
    <Foldout open={open} id="fold" role="region" label="Provider guide">
      <p>Guide content</p>
    </Foldout>
  );
}

describe('Foldout', () => {
  afterEach(() => {
    delete document.documentElement.dataset.motion;
    vi.restoreAllMocks();
  });

  it('opens, exposes id/role/label, keeps content mounted while closing, then unmounts', async () => {
    const { rerender } = render(<Harness open />);
    const outer = document.getElementById('fold')!;
    expect(outer).not.toBeNull();
    const region = screen.getByRole('region', { name: 'Provider guide' });
    expect(region).toHaveTextContent('Guide content');
    await waitFor(() => expect(outer).toHaveAttribute('data-open'));

    rerender(<Harness open={false} />);
    // Still mounted while the close transition runs, but hidden from AT and inert.
    expect(screen.getByText('Guide content')).toBeInTheDocument();
    expect(outer).toHaveAttribute('data-closing');
    expect(outer).toHaveAttribute('aria-hidden', 'true');
    expect(region).toHaveAttribute('inert');

    await waitFor(() => expect(screen.queryByText('Guide content')).toBeNull());
  });

  it('renders nothing until first opened, then expands', async () => {
    const { rerender } = render(<Harness open={false} />);
    expect(screen.queryByText('Guide content')).toBeNull();
    rerender(<Harness open />);
    expect(await screen.findByText('Guide content')).toBeInTheDocument();
    await waitFor(() => expect(document.getElementById('fold')).toHaveAttribute('data-open'));
  });

  it('opens and closes immediately under reduced motion', () => {
    document.documentElement.dataset.motion = 'reduce';
    const { rerender } = render(<Harness open />);
    const outer = document.getElementById('fold')!;
    expect(outer).toHaveAttribute('data-open');
    rerender(<Harness open={false} />);
    expect(screen.queryByText('Guide content')).toBeNull();
  });

  it('tracks dynamic content height through ResizeObserver', async () => {
    let callback: ResizeObserverCallback | null = null;
    const Original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(cb: ResizeObserverCallback) { callback = cb; }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    try {
      render(<Harness open />);
      const content = screen.getByRole('region', { name: 'Provider guide' }) as HTMLElement;
      const outer = document.getElementById('fold')!;
      await waitFor(() => expect(outer).toHaveAttribute('data-open'));
      let h = 120;
      Object.defineProperty(content, 'offsetHeight', { configurable: true, get: () => h });
      act(() => { callback?.([], {} as ResizeObserver); });
      expect(outer.style.getPropertyValue('--fold-h')).toBe('120px');
      h = 260;
      act(() => { callback?.([], {} as ResizeObserver); });
      expect(outer.style.getPropertyValue('--fold-h')).toBe('260px');
    } finally {
      globalThis.ResizeObserver = Original;
    }
  });
});
