import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Odometer } from './Odometer';

vi.mock('@number-flow/react', () => ({
  default: (props: { value: number; suffix?: string }) => <span data-number-flow={String(props.value)}>{props.value}{props.suffix ?? ''}</span>,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  delete document.documentElement.dataset.motion;
});

describe('Odometer', () => {
  it('renders the formatted real value in the jsdom/test fallback with aria-label', () => {
    const expected = `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(12345.6)} tok`;
    render(<Odometer value={12345.6} format={{ maximumFractionDigits: 1 }} suffix=" tok" />);
    const node = screen.getByRole('img', { name: expected });
    expect(node).toHaveAttribute('data-odometer', 'static');
    expect(screen.getByText(expected)).toBeInTheDocument();
    expect(document.querySelector('[data-number-flow]')).toBeNull();
  });

  it('uses the caller label for aria-label when provided and still formats prefix/suffix', () => {
    render(<Odometer value={42} prefix="$" suffix="%" label="Speed" />);
    const node = screen.getByRole('img', { name: 'Speed' });
    expect(node).toHaveTextContent('$42%');
  });

  it('stays static under reduced motion', () => {
    vi.stubEnv('MODE', 'development');
    document.documentElement.dataset.motion = 'reduce';
    render(<Odometer value={42} suffix="%" />);
    expect(screen.getByRole('img', { name: '42%' })).toHaveAttribute('data-odometer', 'static');
    expect(document.querySelector('[data-number-flow]')).toBeNull();
  });

  it('lazy-loads @number-flow/react in flow mode', async () => {
    vi.stubEnv('MODE', 'development');
    document.documentElement.dataset.motion = 'full';
    render(<Odometer value={42} suffix="%" />);
    expect(screen.getByRole('img', { name: '42%' })).toHaveAttribute('data-odometer', 'flow');
    await waitFor(() => expect(document.querySelector('[data-number-flow]')).not.toBeNull());
    expect(screen.getByRole('img', { name: '42%' })).toHaveTextContent('42%');
  });
});
