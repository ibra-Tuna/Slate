import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Odometer } from './Odometer';

describe('Odometer', () => {
  it('renders the formatted real value with aria-label', () => {
    const expected = `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(12345.6)} tok`;
    render(<Odometer value={12345.6} format={{ maximumFractionDigits: 1 }} suffix=" tok" />);
    const node = screen.getByRole('img', { name: expected });
    expect(node).toHaveAttribute('data-odometer', 'static');
    expect(screen.getByText(expected)).toBeInTheDocument();
  });

  it('uses the caller label for aria-label when provided and still formats prefix/suffix', () => {
    render(<Odometer value={42} prefix="$" suffix="%" label="Speed" />);
    const node = screen.getByRole('img', { name: 'Speed' });
    expect(node).toHaveTextContent('$42%');
  });

  it('never renders placeholder digit runs', () => {
    render(<Odometer value={7.25} format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }} />);
    const text = screen.getByRole('img').textContent ?? '';
    expect(text).not.toContain('0123456789');
  });
});
