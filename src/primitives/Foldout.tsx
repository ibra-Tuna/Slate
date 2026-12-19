import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { prefersReducedMotion } from '../lib/motionPref';
import s from './Foldout.module.css';

export interface FoldoutProps {
  open: boolean;
  children: ReactNode;
  id?: string;
  className?: string;
  contentClassName?: string;
  role?: 'region';
  label?: string;
}

/**
 * Foldout that keeps its content intact while opening/closing. The outer box stays at
 * `overflow: clip`; the inner content's bottom margin carries the measured height, so only
 * margin animates (never the content's size, transform or opacity). A ResizeObserver keeps
 * nested foldouts and dynamic content in sync while open; reduced motion opens/closes at once.
 */
export function Foldout({ open, children, id, className, contentClassName, role, label }: FoldoutProps) {
  const [mounted, setMounted] = useState(open);
  const [expanded, setExpanded] = useState(false);
  const [height, setHeight] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (open) {
      if (!mounted) { setMounted(true); return; }
      if (ref.current) setHeight(ref.current.offsetHeight);
      if (prefersReducedMotion()) { setExpanded(true); return; }
      const raf = requestAnimationFrame(() => setExpanded(true));
      return () => cancelAnimationFrame(raf);
    }
    if (!mounted) { setExpanded(false); return; }
    if (ref.current) setHeight(ref.current.offsetHeight);
    setExpanded(false);
    if (prefersReducedMotion()) { setMounted(false); return; }
    const timer = window.setTimeout(() => setMounted(false), 200);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);

  useLayoutEffect(() => {
    if (!mounted) return;
    const el = ref.current;
    if (!el) return;
    const measure = () => setHeight(el.offsetHeight);
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [mounted, children]);

  if (!mounted) return null;
  return (
    <div
      id={id}
      className={[s.foldout, className].filter(Boolean).join(' ')}
      data-open={expanded ? '' : undefined}
      data-closing={!open ? '' : undefined}
      aria-hidden={!open ? true : undefined}
      style={{ '--fold-h': `${height}px` } as CSSProperties}
    >
      <div ref={ref} className={[s.content, contentClassName].filter(Boolean).join(' ')} role={role} aria-label={label} inert={!open}>
        {children}
      </div>
    </div>
  );
}
