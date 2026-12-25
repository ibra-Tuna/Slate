import * as RCM from '@radix-ui/react-context-menu';
import { cloneElement, useRef, useState, type HTMLAttributes, type MouseEvent, type ReactElement } from 'react';
import { useDialogContainer } from './Dialog';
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
  const container = useDialogContainer();
  const opener = useRef<HTMLElement | null>(null);
  useLayer(open, { kind: 'menu', returnFocus: true, passEscape: true, opener: opener.current, onEscape: () => setOpen(false) });
  const trigger = cloneElement(children as ReactElement<HTMLAttributes<HTMLElement>>, {
    onContextMenuCapture: (e: MouseEvent<HTMLElement>) => {
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement && active !== document.body
        ? active
        : (e.currentTarget.querySelector<HTMLElement>('button:not([disabled]), [tabindex]') ?? null);
    },
  });
  return (
    <RCM.Root onOpenChange={setOpen} modal={false}>
      <RCM.Trigger asChild>{trigger}</RCM.Trigger>
      <RCM.Portal container={container ?? undefined}>
        <RCM.Content className={s.content} collisionPadding={8} onCloseAutoFocus={e => e.preventDefault()}>
          {renderEntries(kit, items)}
        </RCM.Content>
      </RCM.Portal>
    </RCM.Root>
  );
}
