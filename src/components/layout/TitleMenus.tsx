import * as RM from '@radix-ui/react-menubar';
import { useCallback, useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { Icon } from '../../design/icons/Icon';
import { THEMES } from '../../design/themes';
import { useCommands } from '../../lib/CommandsContext';
import type { AppCommand } from '../../lib/commands';
import { useLayer, useLayerStack } from '../../primitives/LayerStackProvider';
import { commandItem, renderEntries, sep, type MenuEntry, type MenuKit } from '../../primitives/menuItems';
import { HOVER_INTENT_MS, inSafeCorridor, rectFromElement, type PointerPoint, type PointerRect } from '../../primitives/safePolygon';
import { useAppStore } from '../../store/StoreProvider';
import menu from '../../primitives/Menu.module.css';
import s from './TitleBar.module.css';

const kit = {
  Item: RM.Item, Separator: RM.Separator, Label: RM.Label, Sub: RM.Sub, SubTrigger: RM.SubTrigger,
  SubContent: RM.SubContent, Portal: RM.Portal, RadioGroup: RM.RadioGroup, RadioItem: RM.RadioItem, ItemIndicator: RM.ItemIndicator,
} as unknown as MenuKit;

export type TitleMenuId = 'file' | 'view' | 'session';

export function useTitleMenuModel(): { id: TitleMenuId; label: string; items: MenuEntry[] }[] {
  const cmds = useCommands();
  const theme = useAppStore(st => st.settings.appearance.theme);
  const fontSize = useAppStore(st => st.settings.appearance.fontSize);
  const setAppearance = useAppStore(st => st.setAppearance);
  return useMemo(() => {
    const c = (id: string, o?: Parameters<typeof commandItem>[1]) => commandItem(cmds.find((x: AppCommand) => x.id === id), o);
    return [
      { id: 'file', label: 'File', items: [...c('session.new'), ...c('tab.new'), ...c('folder.open'), sep('f1'), ...c('thread.export'), sep('f2'), ...c('palette.open'), ...c('settings.open')] },
      {
        id: 'view', label: 'View', items: [
          ...c('view.drawer'), ...c('view.inspector'), ...c('view.terminal'), sep('v1'),
          { type: 'sub', id: 'theme', label: 'Theme', items: [{ type: 'radio', id: 'themes', value: theme, options: THEMES.map(t => ({ value: t.id, label: t.label })), onChange: v => setAppearance({ theme: v, followSystem: false }) }] },
          { type: 'sub', id: 'font', label: 'Font size', items: [{ type: 'radio', id: 'fonts', value: String(fontSize), options: [13, 14, 15, 16].map(n => ({ value: String(n), label: `${n}px` })), onChange: v => setAppearance({ fontSize: Number(v) }) }] },
          sep('v3'), ...c('view.zoomIn'), ...c('view.zoomOut'), ...c('view.zoomReset'),
          sep('v2'), ...c('view.fullscreen'),
        ],
      },
      { id: 'session', label: 'Session', items: [...c('thread.clear'), ...c('thread.compact'), ...c('checkpoint.save'), sep('s1'), ...c('shortcuts.open')] },
    ];
  }, [cmds, theme, fontSize, setAppearance]);
}

/**
 * File / View / Session (Radix Menubar): ←/→ move between menus, items have role="menuitem"
 * (A11Y-5). Pointer hover opening/switching/closing uses a ~50ms intent timer plus a
 * safe-polygon corridor (pointer + target four corners) so diagonal travel into the menu never
 * closes or switches it, while leaving the corridor closes a hover-opened menu after the delay.
 * Radix submenus already ship the same pointer-grace corridor for flyouts.
 */
export function TitleMenus({ value, onValueChange }: { value: string; onValueChange: (v: string) => void }) {
  const model = useTitleMenuModel();
  const stack = useLayerStack();
  const baseSize = useRef(0);
  const prevValue = useRef('');
  if (value && !prevValue.current) baseSize.current = stack.size;
  prevValue.current = value;
  useLayer(value !== '', { kind: 'menu', returnFocus: false, onEscape: () => onValueChange('') });

  const triggerEls = useRef(new Map<string, HTMLElement>());
  const contentEls = useRef(new Map<string, HTMLElement>());
  const pointer = useRef<PointerPoint | null>(null);
  const hoveredTrigger = useRef<string | null>(null);
  /** Only hover-opened menus auto-close on pointer leave; click/keyboard menus stay persistent. */
  const openSource = useRef<'hover' | 'other'>('other');
  const corridor = useRef<{ from: PointerPoint; target: PointerRect } | null>(null);
  const openTimer = useRef<number | undefined>(undefined);
  const closeTimer = useRef<number | undefined>(undefined);
  const valueRef = useRef(value);
  valueRef.current = value;
  const changeRef = useRef(onValueChange);
  changeRef.current = onValueChange;

  const clearOpenTimer = useCallback(() => {
    if (openTimer.current !== undefined) {
      window.clearTimeout(openTimer.current);
      openTimer.current = undefined;
    }
  }, []);

  const cancelClose = useCallback(() => {
    if (closeTimer.current !== undefined) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = undefined;
    }
  }, []);

  const closeNow = useCallback(() => {
    clearOpenTimer();
    cancelClose();
    corridor.current = null;
    if (!valueRef.current) return;
    openSource.current = 'other';
    changeRef.current('');
  }, [clearOpenTimer, cancelClose]);

  const scheduleClose = useCallback(() => {
    if (!valueRef.current || openSource.current !== 'hover') return;
    cancelClose();
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = undefined;
      if (openSource.current !== 'hover' || !valueRef.current || hoveredTrigger.current) return;
      closeNow();
    }, HOVER_INTENT_MS);
  }, [cancelClose, closeNow]);

  const openFromHover = useCallback((id: string) => {
    if (valueRef.current === id) return;
    cancelClose();
    corridor.current = null;
    if (!valueRef.current) openSource.current = 'hover';
    changeRef.current(id);
  }, [cancelClose]);

  const scheduleOpen = useCallback((id: string) => {
    clearOpenTimer();
    if (valueRef.current === id) return;
    openTimer.current = window.setTimeout(() => {
      openTimer.current = undefined;
      if (hoveredTrigger.current !== id) return;
      openFromHover(id);
    }, HOVER_INTENT_MS);
  }, [clearOpenTimer, openFromHover]);

  // Track the pointer so the intent corridor is evaluated against current movement, not just
  // the moment the pointer left the trigger.
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const p = { x: e.clientX, y: e.clientY };
      pointer.current = p;
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest?.('[role="menubar"], [role="menu"]')) {
        cancelClose();
        corridor.current = null;
        return;
      }
      const pending = corridor.current;
      if (!pending) return;
      if (inSafeCorridor(p, pending.from, pending.target)) {
        cancelClose();
      } else {
        corridor.current = null;
        scheduleClose();
      }
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [cancelClose, scheduleClose]);

  useEffect(() => () => { clearOpenTimer(); cancelClose(); }, [clearOpenTimer, cancelClose]);

  useEffect(() => {
    if (value) return;
    clearOpenTimer();
    cancelClose();
    corridor.current = null;
    hoveredTrigger.current = null;
    openSource.current = 'other';
  }, [value, clearOpenTimer, cancelClose]);

  const handleValueChange = (next: string) => {
    if (!next) {
      clearOpenTimer();
      cancelClose();
      corridor.current = null;
    } else if (next !== valueRef.current) {
      openSource.current = 'other';
    }
    onValueChange(next);
  };

  const onTriggerEnter = (id: string) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'touch') return;
    // Radix's menubar switches menus immediately on pointer enter; block that and use intent.
    e.preventDefault();
    pointer.current = { x: e.clientX, y: e.clientY };
    hoveredTrigger.current = id;
    cancelClose();
    corridor.current = null;
    if (valueRef.current !== id) scheduleOpen(id);
  };

  const onTriggerLeave = () => {
    hoveredTrigger.current = null;
    clearOpenTimer();
    if (openSource.current !== 'hover' || !valueRef.current) return;
    const activeId = valueRef.current;
    const target = rectFromElement(contentEls.current.get(activeId));
    if (target && pointer.current) corridor.current = { from: pointer.current, target };
    scheduleClose();
  };

  const onTriggerPointerDown = () => {
    clearOpenTimer();
    cancelClose();
    corridor.current = null;
    openSource.current = 'other';
  };

  const onTriggerKeyDown = () => {
    clearOpenTimer();
    cancelClose();
    corridor.current = null;
    openSource.current = 'other';
  };

  const onContentEnter = () => {
    cancelClose();
    corridor.current = null;
  };

  const onContentLeave = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (openSource.current !== 'hover' || valueRef.current !== e.currentTarget.dataset.menuId) return;
    const related = e.relatedTarget instanceof Element ? e.relatedTarget : null;
    if (related?.closest?.('[role="menu"], [role="menubar"]')) return;
    const target = rectFromElement(triggerEls.current.get(e.currentTarget.dataset.menuId ?? ''));
    if (target && pointer.current) corridor.current = { from: pointer.current, target };
    scheduleClose();
  };

  return (
    <RM.Root className={s.menubar} value={value} onValueChange={handleValueChange} aria-label="Main menu" loop>
      {model.map(m => (
        <RM.Menu key={m.id} value={m.id}>
          <RM.Trigger
            ref={el => { if (el) triggerEls.current.set(m.id, el); else triggerEls.current.delete(m.id); }}
            className={s.trigger}
            onPointerEnter={onTriggerEnter(m.id)}
            onPointerLeave={onTriggerLeave}
            onPointerDown={onTriggerPointerDown}
            onKeyDown={onTriggerKeyDown}
          >
            {m.label}
            <Icon name="chevron-down" size={12} className={s.chev} />
          </RM.Trigger>
          <RM.Portal>
            <RM.Content
              ref={el => { if (el) contentEls.current.set(m.id, el); else contentEls.current.delete(m.id); }}
              className={menu.content}
              align="start"
              sideOffset={4}
              collisionPadding={8}
              data-menu-id={m.id}
              onPointerEnter={onContentEnter}
              onPointerLeave={onContentLeave}
              // Keep the menu open while the pointer/focus travels to the next menubar trigger.
              onFocusOutside={e => e.preventDefault()}
              onCloseAutoFocus={e => { if (stack.size > baseSize.current) e.preventDefault(); }}
            >
              {renderEntries(kit, m.items)}
            </RM.Content>
          </RM.Portal>
        </RM.Menu>
      ))}
    </RM.Root>
  );
}
