import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { IconGallery } from './IconGallery';

describe('<IconGallery>', () => {
  it('renders the dev-only brand motion preview and switches presets', async () => {
    render(<IconGallery />);
    expect(screen.getByTestId('icon-gallery')).toBeInTheDocument();
    const monogram = screen.getByRole('button', { name: 'Monogram' });
    const cascade = screen.getByRole('button', { name: 'Pixel Cascade' });
    expect(monogram).toHaveAttribute('aria-pressed', 'true');
    expect(cascade).toHaveAttribute('aria-pressed', 'false');
    // jsdom has no 2D canvas backend, so the preview demonstrates its static fallback here.
    await waitFor(() => expect(screen.getByRole('img', { name: 'slate.' })).toHaveAttribute('data-slate-mark', 'wordmark'));

    fireEvent.click(cascade);
    expect(cascade).toHaveAttribute('aria-pressed', 'true');
    expect(monogram).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => expect(screen.getByRole('img', { name: 'slate.' })).toHaveAttribute('data-slate-mark', 'wordmark'));

    fireEvent.click(screen.getByRole('button', { name: 'Replay mark' }));
    expect(screen.getByRole('img', { name: 'slate.' })).toBeInTheDocument();
  });
});
