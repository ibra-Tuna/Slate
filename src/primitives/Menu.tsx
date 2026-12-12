import * as RDM from '@radix-ui/react-dropdown-menu';
import { useRef, useState, type ReactElement } from 'react';
import { useLayer, useLayerStack } from './LayerStackProvider';
import { renderEntries, type MenuEntry, type MenuKit } from './menuItems';
import s from './Menu.module.css';

export const dropdownKit: MenuKit = {
  Item: RDM.Item, Separator: RDM.Separator, Label: RDM.Label, Sub: RDM.Sub, SubTrigger: RDM.SubTrigger,
  SubContent: RDM.SubContent, Portal: RDM.Portal, RadioGroup: RDM.RadioGroup, RadioItem: RDM.RadioItem, ItemIndicator: RDM.ItemIndicator,
};

export interface MenuProps {
  trigger: ReactElement;
  items: readonly MenuEntry[];
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  label?: string;
}

/**
 * Dropdown menu (Radix): roles, roving focus, typeahead and viewport fitting.
 * Registered in the LayerStack so Esc closes it first; no open animation when opened by keyboard.
 */
export function Menu({ trigger, items, align = 'start', side = 'bottom', label }: MenuProps) {
  const [open, setOpen] = useState(false);
  const viaKeyboard = useRef(false);
  const stack = useLayerStack();
  useLayer(open, { kind: 'menu', returnFocus: false, onEscape: () => setOpen(false) });
  return (
    <RDM.Root open={open} onOpenChange={setOpen} modal={false}>
      <RDM.Trigger
        asChild
        onPointerDown={() => (viaKeyboard.current = false)}
        onKeyDown={e => { if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) viaKeyboard.current = true; }}
      >
        {trigger}
      </RDM.Trigger>
      <RDM.Portal>
        <RDM.Content
          className={s.content}
          align={align}
          side={side}
          sideOffset={4}
          collisionPadding={8}
          aria-label={label}
          data-instant={viaKeyboard.current ? '' : undefined}
          // a layer opened from an item keeps focus; otherwise Radix returns focus to the trigger
          onCloseAutoFocus={e => { if (stack.size > 0) e.preventDefault(); }}
        >
          {renderEntries(dropdownKit, items)}
        </RDM.Content>
      </RDM.Portal>
    </RDM.Root>
  );
}
