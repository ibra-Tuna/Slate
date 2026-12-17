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
    // Hidden windows stop drawing CSS loops (D-12); the same wake-ups open the gate when
    // rAF was stalled (occluded window, restored maximized).
    const wake = () => {
      root.toggleAttribute('data-anim-paused', document.hidden);
      if (!document.hidden) clear();
    };
    root.toggleAttribute('data-anim-paused', document.hidden);
    const id = requestAnimationFrame(clear);
    const timer = setTimeout(clear, 250);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('resize', wake);
    return () => {
      cancelAnimationFrame(id);
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('resize', wake);
      root.removeAttribute('data-anim-paused');
    };
  }, []);
}

export default function App({ store: given, onShellReady, mac }: AppProps) {
  const [store] = useState(() => {
    const st = given ?? createAppStore();
    if (st.getState().tabs.length === 0) st.getState().addTab({ title: 'New project' });
    return st;
  });
  const [booted, setBooted] = useState(() => document.documentElement.dataset.boot !== 'loading');
  useAppearance(store);
  usePreloadGate();
  useEffect(() => {
    const onReady = () => setBooted(true);
    window.addEventListener('slate:boot-ready', onReady);
    if (document.documentElement.dataset.boot === 'ready') setBooted(true);
    return () => window.removeEventListener('slate:boot-ready', onReady);
  }, []);
  useEffect(() => {
    document.getElementById('root')?.toggleAttribute('inert', !booted);
  }, [booted]);
  useEffect(() => { onShellReady?.(); }, [onShellReady]);
  return (
    <StoreProvider store={store}>
      <LayerStackProvider>
        <TooltipProvider>
          <AppShell mac={mac} booted={booted} />
        </TooltipProvider>
      </LayerStackProvider>
    </StoreProvider>
  );
}
