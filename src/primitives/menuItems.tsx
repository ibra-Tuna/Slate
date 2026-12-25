import type * as RDM from '@radix-ui/react-dropdown-menu';
import type { ComponentType, ReactNode } from 'react';
import { Icon, type IconName } from '../design/icons/Icon';
import { isEnabled, type AppCommand } from '../lib/commands';
import { ariaKeys, formatCombo } from '../lib/shortcuts';
import { useDialogContainer } from './Dialog';
import s from './Menu.module.css';

/** Declarative menu model shared by Menu, Menubar and ContextMenu. */
export type MenuEntry =
  | { type?: 'item'; id: string; label: string; icon?: IconName; shortcut?: string; disabled?: boolean; title?: string; onSelect: () => void }
  | { type: 'separator'; id: string }
  | { type: 'label'; id: string; label: string }
  | { type: 'radio'; id: string; value: string; options: readonly { value: string; label: string }[]; onChange: (v: string) => void }
  | { type: 'sub'; id: string; label: string; icon?: IconName; items: MenuEntry[] };

export const sep = (id: string): MenuEntry => ({ type: 'separator', id });

/** A command as a menu item (disabled with its pending reason when it can't run yet). */
export function commandItem(cmd: AppCommand | undefined, overrides: { label?: string; icon?: IconName } = {}): MenuEntry[] {
  if (!cmd) return [];
  return [{
    id: cmd.id, label: overrides.label ?? cmd.label, icon: overrides.icon, shortcut: cmd.shortcut,
    disabled: !isEnabled(cmd), title: cmd.pending, onSelect: cmd.run,
  }];
}

/** The Radix parts every menu flavour shares (DropdownMenu, Menubar and ContextMenu have the same API). */
export interface MenuKit {
  Item: ComponentType<RDM.DropdownMenuItemProps>;
  Separator: ComponentType<RDM.DropdownMenuSeparatorProps>;
  Label: ComponentType<RDM.DropdownMenuLabelProps>;
  Sub: ComponentType<RDM.DropdownMenuSubProps>;
  SubTrigger: ComponentType<RDM.DropdownMenuSubTriggerProps>;
  SubContent: ComponentType<RDM.DropdownMenuSubContentProps>;
  Portal: ComponentType<{ children?: ReactNode; container?: HTMLElement | null }>;
  RadioGroup: ComponentType<RDM.DropdownMenuRadioGroupProps>;
  RadioItem: ComponentType<RDM.DropdownMenuRadioItemProps>;
  ItemIndicator: ComponentType<RDM.DropdownMenuItemIndicatorProps>;
}

export function renderEntries(kit: MenuKit, entries: readonly MenuEntry[]): ReactNode {
  const container = useDialogContainer();
  return entries.map(e => {
    switch (e.type) {
      case 'separator':
        return <kit.Separator key={e.id} className={s.sep} />;
      case 'label':
        return <kit.Label key={e.id} className={s.groupLabel}>{e.label}</kit.Label>;
      case 'radio':
        return (
          <kit.RadioGroup key={e.id} value={e.value} onValueChange={e.onChange}>
            {e.options.map(o => (
              <kit.RadioItem key={o.value} value={o.value} className={s.item}>
                <span className={s.label}>
                  <span className={s.check}>
                    <kit.ItemIndicator><Icon name="check" size={12} /></kit.ItemIndicator>
                  </span>
                  {o.label}
                </span>
              </kit.RadioItem>
            ))}
          </kit.RadioGroup>
        );
      case 'sub':
        return (
          <kit.Sub key={e.id}>
            <kit.SubTrigger className={s.item}>
              <span className={s.label}>{e.icon && <Icon name={e.icon} size={14} className={s.itemIcon} animate />}{e.label}</span>
              <Icon name="chevron-right" size={12} className={s.chev} />
            </kit.SubTrigger>
            <kit.Portal container={container ?? undefined}>
              <kit.SubContent className={s.content} sideOffset={4} alignOffset={-4} collisionPadding={8}>
                {renderEntries(kit, e.items)}
              </kit.SubContent>
            </kit.Portal>
          </kit.Sub>
        );
      default:
        return (
          <kit.Item
            key={e.id}
            className={s.item}
            disabled={e.disabled}
            title={e.disabled ? e.title : undefined}
            aria-keyshortcuts={e.shortcut ? ariaKeys(e.shortcut) : undefined}
            onSelect={() => e.onSelect()}
          >
            <span className={s.label}>{e.icon && <Icon name={e.icon} size={14} className={s.itemIcon} animate />}{e.label}</span>
            {e.shortcut && <span className={s.keys} aria-hidden="true">{formatCombo(e.shortcut)}</span>}
          </kit.Item>
        );
    }
  });
}
