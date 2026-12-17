import { lazy, type ComponentProps, type ComponentType } from 'react';

export interface Preloadable<T extends ComponentType<any>> {
  /** Render the resolved component directly once preloaded, else fall back to React.lazy. */
  Component: T;
  preload: () => Promise<unknown>;
}

/**
 * React.lazy wrapper whose module is awaited during boot. Once `preload()` resolves the
 * component renders synchronously on first use, so opening a panel never shows a fallback.
 */
export function lazyPreload<T extends ComponentType<any>>(loader: () => Promise<{ default: T }>): Preloadable<T> {
  let Resolved: T | null = null;
  let pending: Promise<{ default: T }> | null = null;
  const preload = () => {
    pending ??= loader().then(m => {
      Resolved = m.default;
      return m;
    });
    return pending;
  };
  const Lazy = lazy(preload);
  function Preloaded(props: ComponentProps<T>) {
    return Resolved ? <Resolved {...props} /> : <Lazy {...props} />;
  }
  return { Component: Preloaded as unknown as T, preload };
}
