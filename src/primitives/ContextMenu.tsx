import * as RCM from '@radix-ui/react-context-menu';
import { useState, type ReactElement } from 'react';
import { useLayer } from './LayerStackProvider';
import { renderEntries, type MenuEntry, type MenuKit } from './menuItems';
import s from './Menu.module.css';

const kit = {
  Item: RCM.Item, Separator: RCM.Separator, Label: RCM.Label, Sub: RCM.Sub, SubTrigger: RCM.SubTrigger,
  SubContent: RCM.SubContent, Portal: RCM.Portal, RadioGroup: RCM.RadioGroup, RadioItem: RCM.RadioItem, ItemIndicator: RCM.ItemIndicator,
} as unknown as MenuKit;

/** Right-click / Shift+F10 / Menu key menu for an element (§5.9). */
export function ContextMenu({ children, items }: { children: ReactElement; items: readonly MenuEntry[] }) {
  const [open, setOpen] = useState(false);
  useLayer(open, { kind: 'menu', returnFocus: false, passEscape: true, onEscape: () => setOpen(false) });
  return (
    <RCM.Root onOpenChange={setOpen} modal={false}>
      <RCM.Trigger asChild>{children}</RCM.Trigger>
      <RCM.Portal>
        <RCM.Content className={s.content} collisionPadding={8}>
          {renderEntries(kit, items)}
        </RCM.Content>
      </RCM.Portal>
    </RCM.Root>
  );
}
