import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SkeletonRows } from './Skeleton';

afterEach(() => { delete document.documentElement.dataset.motion; });

describe('SkeletonRows', () => {
  it('renders labelled busy rows with token-driven row height and gap', () => {
    const { container } = render(<SkeletonRows label="Loading models" count={3} rowHeight={56} gap={8} />);
    const status = screen.getByRole('status', { name: 'Loading models' });
    expect(status).toHaveAttribute('aria-busy', 'true');
    expect(status.style.getPropertyValue('--sk-row-h')).toBe('56px');
    expect(status.style.getPropertyValue('--sk-gap')).toBe('8px');
    expect(container.querySelectorAll('[data-skeleton-row]')).toHaveLength(3);
    expect(screen.getByText('Loading models')).toHaveClass('sr-only');
  });

  it('is unlabelled and non-busy by default', () => {
    const { container } = render(<SkeletonRows count={2} />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(container.firstElementChild).not.toHaveAttribute('aria-busy');
    expect(container.querySelectorAll('[data-skeleton-row]')).toHaveLength(2);
  });

  it('keeps static placeholder rows under reduced motion', () => {
    document.documentElement.dataset.motion = 'reduce';
    const { container } = render(<SkeletonRows label="Loading history" count={4} rowHeight={48} />);
    expect(screen.getByRole('status', { name: 'Loading history' })).toBeInTheDocument();
    expect(container.querySelectorAll('[data-skeleton-row]')).toHaveLength(4);
  });
});
