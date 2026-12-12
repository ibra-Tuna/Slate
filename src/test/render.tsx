import { render, type RenderOptions } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement, ReactNode } from 'react';
import { LayerStackProvider } from '../primitives/LayerStackProvider';
import { TooltipProvider } from '../primitives/Tooltip';
import { createAppStore, type AppStore, type CreateAppStoreOptions } from '../store/createAppStore';
import { StoreProvider } from '../store/StoreProvider';

/** Render without providers (App brings its own) plus a userEvent instance. */
export function renderApp(ui: ReactElement, options?: Omit<RenderOptions, 'queries'>) {
  const user = userEvent.setup();
  return { user, ...render(ui, options) };
}

/** Fresh store per test (§5.12 D.1) + LayerStack + Tooltip providers. */
export function renderWithStore(ui: ReactElement, opts: CreateAppStoreOptions & { store?: AppStore } = {}) {
  const store = opts.store ?? createAppStore(opts);
  const user = userEvent.setup();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StoreProvider store={store}>
      <LayerStackProvider>
        <TooltipProvider>{children}</TooltipProvider>
      </LayerStackProvider>
    </StoreProvider>
  );
  return { store, user, ...render(ui, { wrapper }) };
}

export * from '@testing-library/react';
