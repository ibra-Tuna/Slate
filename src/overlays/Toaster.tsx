import { useEffect, useRef, useState, type FocusEvent } from 'react';
import { m } from 'motion/react';
import type { Toast } from '../shared/uiTypes';
import { AnimatedIcon } from '../design/icons/AnimatedIcon';
import { Icon } from '../design/icons/Icon';
import { Button } from '../primitives/Button';
import { IconButton } from '../primitives/IconButton';
import { useAppStore } from '../store/StoreProvider';
import s from './Toaster.module.css';

/**
 * Bottom-right toasts: max 3, newest on top, hover/focus pauses. Multiple toasts collapse
 * into a compact pile (the newest stays a full row, older ones peek); hovering or focusing
 * the region expands every row. Removal stays synchronous with store state (no exit
 * presence); Motion `layout` slides the remaining rows into place.
 */
export function Toaster() {
  const toasts = useAppStore(st => st.toasts);
  const dismiss = useAppStore(st => st.dismissToast);
  const [expanded, setExpanded] = useState(false);
  const multiple = toasts.length > 1;
  useEffect(() => { if (toasts.length === 0) setExpanded(false); }, [toasts.length]);
  const onBlur = (e: FocusEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setExpanded(false);
  };
  return (
    <m.section
      layout
      className={s.region}
      aria-label="Notifications"
      data-pile={multiple ? '' : undefined}
      data-expanded={expanded ? '' : undefined}
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}
      onFocus={() => setExpanded(true)}
      onBlur={onBlur}
    >
      {toasts.map((t, i) => (
        <ToastItem
          key={t.id}
          toast={t}
          dismiss={dismiss}
          collapsed={multiple && !expanded && i > 0}
          pilePaused={expanded}
        />
      ))}
    </m.section>
  );
}

function ToastItem({ toast, dismiss, collapsed, pilePaused }: { toast: Toast; dismiss: (id: string) => void; collapsed: boolean; pilePaused: boolean }) {
  const id = toast.id;
  const [paused, setPaused] = useState(false);
  const hold = paused || pilePaused;
  const remaining = useRef(toast.ms);
  const startedAt = useRef(0);
  useEffect(() => {
    if (hold || remaining.current <= 0) return;
    startedAt.current = Date.now();
    const timer = setTimeout(() => dismiss(id), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current -= Date.now() - startedAt.current;
    };
  }, [hold, id, dismiss]);
  const isError = toast.tone === 'danger';
  return (
    <m.div
      layout
      className={s.toast}
      data-tone={toast.tone}
      data-collapsed={collapsed ? '' : undefined}
      role={isError ? 'alert' : 'status'}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {toast.tone === 'success' && <AnimatedIcon name="success" size={14} className={s.ico} play={1} />}
      {toast.tone === 'danger' && <AnimatedIcon name="error" size={14} className={s.ico} play={1} />}
      {toast.tone === 'neutral' && <Icon name="info" size={14} className={s.ico} />}
      <span className={s.msg}>{toast.message}</span>
      <div className={s.actions}>
        {toast.action && (
          <Button
            size="sm"
            variant="ghost"
            className={s.action}
            onClick={() => { toast.action!.run(); dismiss(id); }}
          >
            {toast.action.label}
          </Button>
        )}
        <IconButton icon="x" iconSize={14} size="sm" label="Dismiss notification" tooltip={false} onClick={() => dismiss(id)} />
      </div>
    </m.div>
  );
}
