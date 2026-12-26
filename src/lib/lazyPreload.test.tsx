import { Suspense, useState } from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { lazyPreload } from './lazyPreload';

function Counter(_props: { rev?: number }) {
  const [count, setCount] = useState(0);
  return <button type="button" onClick={() => setCount(c => c + 1)}>count {count}</button>;
}

function Host({ Widget }: { Widget: ReturnType<typeof lazyPreload<typeof Counter>>['Component'] }) {
  const [rev, setRev] = useState(0);
  return (
    <>
      <Suspense fallback={<span>loading</span>}><Widget rev={rev} /></Suspense>
      <span data-testid="rev">{rev}</span>
      <button type="button" onClick={() => setRev(v => v + 1)}>rerender</button>
    </>
  );
}

describe('lazyPreload', () => {
  it('keeps state when the first mount suspends through lazy and the module resolves later', async () => {
    let resolve!: (m: { default: typeof Counter }) => void;
    const widget = lazyPreload(() => new Promise<{ default: typeof Counter }>(r => { resolve = r; }));
    const user = userEvent.setup();
    render(<Host Widget={widget.Component} />);
    expect(screen.getByText('loading')).toBeInTheDocument();

    await act(async () => {
      resolve({ default: Counter });
      await Promise.resolve();
    });
    const counter = await screen.findByRole('button', { name: 'count 0' });
    await user.click(counter);
    expect(counter).toHaveTextContent('count 1');

    await user.click(screen.getByRole('button', { name: 'rerender' }));
    expect(screen.getByTestId('rev')).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: 'count 1' })).toBe(counter);
  });

  it('renders synchronously without a fallback once preloaded and keeps state across parent renders', async () => {
    const widget = lazyPreload(async () => ({ default: Counter }));
    await widget.preload();
    const user = userEvent.setup();
    render(<Host Widget={widget.Component} />);
    expect(screen.queryByText('loading')).not.toBeInTheDocument();

    const counter = screen.getByRole('button', { name: 'count 0' });
    await user.click(counter);
    await user.click(screen.getByRole('button', { name: 'rerender' }));
    expect(screen.getByTestId('rev')).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: 'count 1' })).toBe(counter);
  });
});
