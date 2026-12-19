import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DecodeText } from './DecodeText';

afterEach(() => {
  delete document.documentElement.dataset.motion;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('DecodeText', () => {
  it('prints the settled text immediately in tests with the visual layer aria-hidden', () => {
    render(<h1 aria-label="What are you building?"><DecodeText text="What are you building?" /></h1>);
    expect(screen.getByRole('heading', { name: 'What are you building?' })).toBeInTheDocument();
    const visual = screen.getByText('What are you building?');
    expect(visual).toHaveAttribute('aria-hidden', 'true');
  });

  it('skips animation under reduced motion', () => {
    vi.stubEnv('MODE', 'development');
    document.documentElement.dataset.motion = 'reduce';
    const raf = vi.fn();
    vi.stubGlobal('requestAnimationFrame', raf);
    render(<DecodeText text="Settle" />);
    expect(screen.getByText('Settle')).toBeInTheDocument();
    expect(raf).not.toHaveBeenCalled();
  });

  it('cancels rAF on text change and unmount', () => {
    vi.stubEnv('MODE', 'development');
    document.documentElement.dataset.motion = 'full';
    let next = 0;
    const cancel = vi.fn();
    const raf = vi.fn(() => ++next);
    vi.stubGlobal('requestAnimationFrame', raf);
    vi.stubGlobal('cancelAnimationFrame', cancel);
    const { rerender, unmount } = render(<DecodeText text="Hello" />);
    expect(raf).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/^[A-Z0-9#%&]{5}$/)).toBeInTheDocument();

    rerender(<DecodeText text="World" />);
    expect(cancel).toHaveBeenCalledWith(1);
    expect(raf).toHaveBeenCalledTimes(2);

    unmount();
    expect(cancel).toHaveBeenCalledWith(2);
  });
});
