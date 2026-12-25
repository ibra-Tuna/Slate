import { createContext, use, useCallback, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { m } from 'motion/react';
import { useLayer } from './LayerStackProvider';
import { IconButton } from './IconButton';
import s from './Dialog.module.css';

/**
 * CODE-97: floating parts (tooltip, popover, menu, submenu) portal into the open dialog so they
 * stay in the browser's top layer. `useDialogContainer()` returns null outside a dialog.
 */
const DialogContainerContext = createContext<HTMLElement | null>(null);
export const useDialogContainer = () => use(DialogContainerContext);

const FOCUSABLE = 'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** Element to focus on open; else the first [data-autofocus], else the first focusable. */
  initialFocus?: RefObject<HTMLElement | null>;
  size?: 'md' | 'wide';
  /** Hide the × button (confirm dialogs keep Cancel in the footer). */
  hideClose?: boolean;
  className?: string;
  /** Render without the standard head/body/foot chrome (palette). */
  bare?: boolean;
  labelledBy?: string;
}

/**
 * Native modal <dialog> (top layer: everything behind is inert). Focus moves in synchronously
 * on open (A11Y-1), Tab is trapped, Esc goes through the LayerStack, and focus returns to
 * the opener on close (A11Y-3).
 *
 * Intentional exception (DESIGN.md "Known exceptions"): the modal base stays native <dialog>,
 * not Radix Dialog. Do not replace it as part of a visual pass.
 */
export function Dialog(props: DialogProps) {
  if (!props.open) return null;
  return <DialogInner {...props} />;
}

function DialogInner({ onClose, title, description, children, footer, initialFocus, size = 'md', hideClose, className, bare, labelledBy }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [dialogEl, setDialogEl] = useState<HTMLDialogElement | null>(null);
  const setDialogRef = useCallback((el: HTMLDialogElement | null) => {
    ref.current = el;
    setDialogEl(el);
  }, []);
  const titleId = useId();
  const descId = useId();
  // push before focusing so the opener is the element that had focus
  useLayer(true, { kind: 'dialog', onEscape: onClose });
  useLayoutEffect(() => {
    const el = ref.current!;
    if (!el.open) {
      try { el.showModal(); } catch { el.setAttribute('open', ''); }
    }
    const target = initialFocus?.current ?? el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector<HTMLElement>(FOCUSABLE);
    target?.focus({ preventScroll: true });
    return () => {
      if (el.open) try { el.close(); } catch { el.removeAttribute('open'); }
    };
  }, [initialFocus]);

  const trap = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== 'Tab') return;
    const items = [...ref.current!.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(n => !n.closest('[inert]'));
    if (!items.length) return;
    const first = items[0]!, last = items[items.length - 1]!;
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  return (
    <m.dialog
      ref={setDialogRef}
      className={[s.dialog, size === 'wide' ? s.wide : '', className].filter(Boolean).join(' ')}
      aria-labelledby={labelledBy ?? titleId}
      aria-describedby={description ? descId : undefined}
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      onKeyDown={trap}
      // Esc is handled by the LayerStack; keep the browser from closing it behind React's back
      onCancel={e => e.preventDefault()}
      onMouseDown={e => { if (e.target === ref.current) onClose(); }}
    >
      <DialogContainerContext value={dialogEl}>
        {bare ? children : (
          <>
            <div className={s.head}>
              <div className={s.headText}>
                <h2 id={titleId} className={s.title}>{title}</h2>
                {description && <p id={descId} className={s.desc}>{description}</p>}
              </div>
              {!hideClose && <IconButton className={s.close} icon="x" iconSize={14} size="sm" label="Close" onClick={onClose} tooltip={false} />}
            </div>
            {children && <div className={s.body}>{children}</div>}
            {footer && <div className={s.foot}>{footer}</div>}
          </>
        )}
      </DialogContainerContext>
    </m.dialog>
  );
}
