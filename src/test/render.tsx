import { render, type RenderOptions } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';

/** Render with the app's providers (none yet; Task 0.4 adds store/appearance) plus a userEvent instance. */
export function renderApp(ui: ReactElement, options?: Omit<RenderOptions, 'queries'>) {
  const user = userEvent.setup();
  return { user, ...render(ui, options) };
}

export * from '@testing-library/react';
