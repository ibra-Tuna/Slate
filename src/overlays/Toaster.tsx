import { useEffect, useRef, useState } from 'react';
import { m } from 'motion/react';
import type { Toast } from '../shared/uiTypes';
import { AnimatedIcon } from '../design/icons/AnimatedIcon';
import { Icon } from '../design/icons/Icon';
import { Button } from '../primitives/Button';
import { IconButton } from '../primitives/IconButton';
import { useAppStore } from '../store/StoreProvider';
import s from './Toaster.module.css';

/** Bottom-right toasts: max 3, newest on top, hover/focus pauses, action button (A5.6). */
export function Toaster() {
  const toasts = useAppStore(st => st.toasts);
  const dismiss = useAppStore(st => st.dismissToast);
  return (
    <section className={s.region} aria-label="Notifications">
      {toasts.map(t => <ToastItem key={t.id} toast={t} dismiss={dismiss} />)}
    </section>
  );
}

function ToastItem({ toast, dismiss }: { toast: Toast; dismiss: (id: string) => void }) {
  const id = toast.id;
  const [paused, setPaused] = useState(false);
  const remaining = useRef(toast.ms);
  const startedAt = useRef(0);
  useEffect(() => {
    if (paused) return;
    startedAt.current = Date.now();
    const timer = setTimeout(() => dismiss(id), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current -= Date.now() - startedAt.current;
    };
  }, [paused, id, dismiss]);
  const isError = toast.tone === 'danger';
  return (
    <m.div
      className={s.toast}
      data-tone={toast.tone}
      role={isError ? 'alert' : 'status'}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {toast.tone === 'success' && <AnimatedIcon name="check-draw" size={14} className={s.ico} play={1} />}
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
