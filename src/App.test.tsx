import { describe, expect, it } from 'vitest';
import App from './App';
import { mockBackend } from './test/ipc';
import { renderApp } from './test/render';

describe('App smoke', () => {
  it('renders the Karen brand', () => {
    mockBackend();
    const { getByText } = renderApp(<App />);
    expect(getByText('Karen')).toBeTruthy();
  });
});
