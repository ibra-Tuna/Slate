import { useEffect, useState, type ReactNode } from 'react';
import { LazyMotion, MotionConfig } from 'motion/react';
import { AppShell } from './components/layout/AppShell';
import { useAppearance } from './hooks/useAppearance';
import { useInputModality } from './hooks/useInputModality';
import { recoverToNewSession } from './lib/projectActions';
import { ErrorBoundary } from './primitives/ErrorBoundary';
import { LayerStackProvider } from './primitives/LayerStackProvider';
import { TooltipProvider } from './primitives/Tooltip';
import { createAppStore, type AppStore } from './store/createAppStore';
import { flushPersistence } from './store/persistence';
import { StoreProvider } from './store/StoreProvider';

/** Motion features load as a separate chunk so entry JS stays inside its gzip budget. */
const loadMotionFeatures = () => import('./design/motionFeatures').then(m => m.default);

/**
 * Keeps Motion aligned with Slate's resolved motion preference (`html[data-motion]`), which
 * also folds in the OS preference. Default system mode uses MotionConfig's `user` setting.
 */
function MotionPreferences({ children }: { children: ReactNode }) {
  const [pref, setPref] = useState<'reduce' | 'full' | undefined>(() => {
    const v = typeof document === 'undefined' ? undefined : document.documentElement.dataset.motion;
    return v === 'reduce' || v === 'full' ? v : undefined;
  });
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => {
      const v = root.dataset.motion;
      setPref(v === 'reduce' || v === 'full' ? v : undefined);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['data-motion'] });
    return () => observer.disconnect();
  }, []);
  const transition = { duration: pref === 'reduce' ? 0 : 0.16, ease: 'easeOut' as const };
  if (pref === 'reduce') return <MotionConfig reducedMotion="always" transition={transition}>{children}</MotionConfig>;
  if (pref === 'full') return <MotionConfig reducedMotion="never" transition={transition}>{children}</MotionConfig>;
  return <MotionConfig reducedMotion="user" transition={transition}>{children}</MotionConfig>;
}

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
  useInputModality();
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
  const reload = async () => {
    try { await flushPersistence(store, true); } catch { /* reload still recovers the view */ }
    window.location.reload();
  };
  return (
    <LazyMotion features={loadMotionFeatures}>
      <MotionPreferences>
        <StoreProvider store={store}>
          <LayerStackProvider>
            <TooltipProvider>
              <ErrorBoundary variant="app" onReload={reload} onStartNewSession={() => recoverToNewSession(store)}>
                <AppShell mac={mac} booted={booted} />
              </ErrorBoundary>
            </TooltipProvider>
          </LayerStackProvider>
        </StoreProvider>
      </MotionPreferences>
    </LazyMotion>
  );
}
