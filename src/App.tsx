import { useEffect, useState } from 'react';
import { AppShell } from './components/layout/AppShell';
import { useAppearance } from './hooks/useAppearance';
import { LayerStackProvider } from './primitives/LayerStackProvider';
import { TooltipProvider } from './primitives/Tooltip';
import { createAppStore, type AppStore } from './store/createAppStore';
import { StoreProvider } from './store/StoreProvider';

export interface AppProps {
  /** Injected in tests; main.tsx passes the bootstrapped store. */
  store?: AppStore;
  /** Called once the shell has committed; main.tsx advances the boot milestone. */
  onShellReady?: () => void;
  /** Force the macOS title-bar layout (tests). */
  mac?: boolean;
}

/** Removes `.preload` after the first frame so nothing transitions on first paint (MOTION-4). */
export function usePreloadGate() {
  useEffect(() => {
    const root = document.documentElement;
    const clear = () => root.classList.remove('preload');
    // rAF can be paused while the window is occluded or restored maximized; a timer and
    // focus/visibility/resize wake-ups guarantee the gate opens either way.
    const id = requestAnimationFrame(clear);
    const timer = setTimeout(clear, 250);
    const wake = () => { if (!document.hidden) clear(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('resize', wake);
    return () => {
      cancelAnimationFrame(id);
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('resize', wake);
    };
  }, []);
}

export default function App({ store: given, onShellReady, mac }: AppProps) {
  const [store] = useState(() => {
    const st = given ?? createAppStore();
    if (st.getState().tabs.length === 0) st.getState().addTab({ title: 'New project' });
    return st;
  });
  useAppearance(store);
  usePreloadGate();
  useEffect(() => { onShellReady?.(); }, [onShellReady]);
  return (
    <StoreProvider store={store}>
      <LayerStackProvider>
        <TooltipProvider>
          <AppShell mac={mac} />
        </TooltipProvider>
      </LayerStackProvider>
    </StoreProvider>
  );
}
