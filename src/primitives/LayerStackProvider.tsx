import { createContext, use, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { LayerStack, type LayerOptions } from './LayerStack';

const Ctx = createContext<LayerStack | null>(null);

/** Provides the app's LayerStack and the single Esc listener (capture phase, so the topmost layer wins). */
export function LayerStackProvider({ children, stack: given }: { children: ReactNode; stack?: LayerStack }) {
  const [stack] = useState(() => given ?? new LayerStack());
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
      if (stack.handleEscape()) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [stack]);
  return <Ctx value={stack}>{children}</Ctx>;
}

export function useLayerStack(): LayerStack {
  const s = use(Ctx);
  if (!s) throw new Error('useLayerStack outside <LayerStackProvider>');
  return s;
}

/**
 * Registers a layer while `open`. Runs in a layout effect so the opener is captured before
 * the layer moves focus, and focus returns in the same commit that closes it.
 */
export function useLayer(open: boolean, opts: LayerOptions) {
  const stack = useLayerStack();
  const latest = useRef(opts);
  latest.current = opts;
  useLayoutEffect(() => {
    if (!open) return;
    return stack.push({
      kind: latest.current.kind,
      returnFocus: latest.current.returnFocus,
      opener: latest.current.opener,
      passEscape: latest.current.passEscape,
      onEscape: () => latest.current.onEscape(),
    });
  }, [open, stack]);
}

/** Re-renders with the current stack depth (e.g. to make the shell inert under modal layers). */
export function useLayerDepth(): number {
  const stack = useLayerStack();
  const [depth, setDepth] = useState(stack.size);
  useEffect(() => stack.subscribe(e => setDepth(e.length)), [stack]);
  return depth;
}
