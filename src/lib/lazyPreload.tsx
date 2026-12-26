import { lazy, useState, type ComponentProps, type ComponentType } from 'react';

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
    // Keep the first chosen target for this mount. Rendering <Lazy> while the module is still
    // loading and <Resolved> on a later parent render swaps the element type (lazy object →
    // component function), so React unmounts the subtree and drops its state. <Lazy> already
    // renders the resolved component synchronously once preloaded, so staying on it is free.
    const [Target] = useState<ComponentType<any>>(() => Resolved ?? Lazy);
    return <Target {...props} />;
  }
  return { Component: Preloaded as unknown as T, preload };
}
