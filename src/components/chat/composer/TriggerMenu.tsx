import { autoUpdate, flip, offset, shift, size, useFloating } from '@floating-ui/react-dom';
import { m } from 'motion/react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from '../../../design/icons/Icon';
import s from './composer.module.css';

export interface MenuItem { id: string; label: string; detail?: string; icon?: IconName }

export interface TriggerMenuProps {
  id: string;
  label: string;
  anchor: HTMLElement | null;
  items: MenuItem[];
  activeIndex: number;
  empty: string;
  onHover: (index: number) => void;
  onPick: (index: number) => void;
}

/**
 * Listbox popover for `@file` and `/skill`. Focus stays in the textarea (aria-activedescendant),
 * so this only renders; keyboard handling lives in the composer. Floating UI keeps it in view.
 */
export function TriggerMenu({ id, label, anchor, items, activeIndex, empty, onHover, onPick }: TriggerMenuProps) {
  const { refs, placement, x, y, update } = useFloating({
    placement: 'top-start', strategy: 'fixed',
    whileElementsMounted: (reference, floating, reposition) =>
      autoUpdate(reference, floating, reposition, { layoutShift: true }),
    middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 }),
      size({ padding: 8, apply({ availableHeight, rects, elements }) {
        elements.floating.style.maxHeight = `${Math.max(120, Math.min(availableHeight, 288))}px`;
        elements.floating.style.width = `${rects.reference.width}px`;
      } })],
  });
  useLayoutEffect(() => { refs.setReference(anchor); }, [anchor, refs]);
  const listRef = useRef<HTMLUListElement>(null);
  // Filtering changes the menu height; recompute explicitly so WebKit never keeps the gap from
  // the previous item count when ResizeObserver does not fire for a replaced child list.
  useEffect(() => { void update(); }, [items, update]);
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }); }, [activeIndex]);

  const origin = `${placement.startsWith('top') ? 'bottom' : 'top'} ${placement.endsWith('-end') ? 'right' : 'left'}`;

  return createPortal(
    <m.div
      ref={refs.setFloating}
      style={{ position: 'fixed', left: x, top: y, transformOrigin: origin }}
      className={s.menu}
      data-testid="trigger-menu"
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
    >
      {items.length === 0
        ? <p className={s.menuEmpty} role="status">{empty}</p>
        : (
          <ul ref={listRef} id={id} role="listbox" aria-label={label} className={s.menuList}>
            {items.map((it, i) => (
              <li
                key={it.id} id={`${id}-${i}`} role="option" aria-selected={i === activeIndex}
                className={s.menuItem} data-active={i === activeIndex ? '' : undefined}
                onMouseEnter={() => onHover(i)}
                onMouseDown={e => { e.preventDefault(); onPick(i); }}
              >
                {it.icon && <Icon name={it.icon} size={14} />}
                <span className={s.menuLabel}>{it.label}</span>
                {it.detail && <span className={s.menuDetail}>{it.detail}</span>}
              </li>
            ))}
          </ul>
        )}
    </m.div>,
    document.body,
  );
}
