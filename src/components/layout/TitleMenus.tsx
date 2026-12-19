import * as RM from '@radix-ui/react-menubar';
import { useMemo } from 'react';
import { Icon } from '../../design/icons/Icon';
import { THEMES } from '../../design/themes';
import { useCommands } from '../../lib/CommandsContext';
import type { AppCommand } from '../../lib/commands';
import { useLayer, useLayerStack } from '../../primitives/LayerStackProvider';
import { commandItem, renderEntries, sep, type MenuEntry, type MenuKit } from '../../primitives/menuItems';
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
          sep('v2'), ...c('view.fullscreen'),
        ],
      },
      { id: 'session', label: 'Session', items: [...c('thread.clear'), ...c('thread.compact'), ...c('checkpoint.save'), sep('s1'), ...c('shortcuts.open')] },
    ];
  }, [cmds, theme, fontSize, setAppearance]);
}

/**
 * File / View / Session (Radix Menubar): ←/→ move between menus, hover switches once one is
 * open, items have role="menuitem" (A11Y-5). The brand monogram is static; the File text
 * trigger is the menu entry point.
 */
export function TitleMenus({ value, onValueChange }: { value: string; onValueChange: (v: string) => void }) {
  const model = useTitleMenuModel();
  const stack = useLayerStack();
  useLayer(value !== '', { kind: 'menu', returnFocus: false, onEscape: () => onValueChange('') });
  return (
    <RM.Root className={s.menubar} value={value} onValueChange={onValueChange} aria-label="Main menu" loop>
      {model.map(m => (
        <RM.Menu key={m.id} value={m.id}>
          <RM.Trigger className={s.trigger}>
            {m.label}
            <Icon name="chevron-down" size={12} className={s.chev} />
          </RM.Trigger>
          <RM.Portal>
            <RM.Content
              className={menu.content}
              align="start"
              sideOffset={4}
              collisionPadding={8}
              // Keep the menu open while the pointer/focus travels to the next menubar trigger.
              onFocusOutside={e => e.preventDefault()}
              onCloseAutoFocus={e => { if (stack.size > 0) e.preventDefault(); }}
            >
              {renderEntries(kit, m.items)}
            </RM.Content>
          </RM.Portal>
        </RM.Menu>
      ))}
    </RM.Root>
  );
}
