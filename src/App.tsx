import { useEffect, useState } from 'react';
import { BootSplash } from './components/brand/BootSplash';
import { AppShell } from './components/layout/AppShell';
import { useAppearance } from './hooks/useAppearance';
import { LayerStackProvider } from './primitives/LayerStackProvider';
import { TooltipProvider } from './primitives/Tooltip';
import { createAppStore, type AppStore } from './store/createAppStore';
import { StoreProvider } from './store/StoreProvider';

export interface AppProps {
  /** Injected in tests; main.tsx passes the bootstrapped store. */
  store?: AppStore;
  /** Show the ≤600 ms boot splash (main.tsx only). */
  boot?: boolean;
  /** Force the macOS title-bar layout (tests). */
  mac?: boolean;
}

/** Removes `.preload` after the first frame so nothing transitions on first paint (MOTION-4). */
export function usePreloadGate() {
  useEffect(() => {
    const id = requestAnimationFrame(() => document.documentElement.classList.remove('preload'));
    return () => cancelAnimationFrame(id);
  }, []);
}

export default function App({ store: given, boot = false, mac }: AppProps) {
  const [store] = useState(() => {
    const st = given ?? createAppStore();
    if (st.getState().tabs.length === 0) st.getState().addTab({ title: 'New project' });
    return st;
  });
  useAppearance(store);
  usePreloadGate();
  const reduced = typeof document !== 'undefined' && document.documentElement.dataset.motion === 'reduce';
  return (
    <StoreProvider store={store}>
      <LayerStackProvider>
        <TooltipProvider>
          <AppShell mac={mac} />
          {boot && <BootSplash reduced={reduced} />}
        </TooltipProvider>
      </LayerStackProvider>
    </StoreProvider>
  );
}
