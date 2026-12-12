import type { CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Icon, type IconName } from '../../design/icons/Icon';
import { useCommand } from '../../lib/CommandsContext';
import { ariaKeys } from '../../lib/shortcuts';
import { Tooltip } from '../../primitives/Tooltip';
import type { LeftPane } from '../../shared/uiTypes';
import { useMainView } from '../settings/viewStore';
import { drawerVisible, leftPaneOf } from '../../store/slices/layout';
import { useAppStore } from '../../store/StoreProvider';
import s from './Shell.module.css';
import { ProfileMenu } from '../profiles/ProfileMenu';

const PANES: { id: LeftPane; label: string; icon: IconName; shortcut: string }[] = [
  { id: 'threads', label: 'Threads', icon: 'chat', shortcut: 'Mod+1' },
  { id: 'history', label: 'History', icon: 'history', shortcut: 'Mod+2' },
  { id: 'files', label: 'Files', icon: 'files', shortcut: 'Mod+3' },
];

/**
 * Rail (§5.6): the active pane has aria-current and the sliding ink pill, shown only while the
 * drawer is open; closed, the active icon is outlined. Clicking the active icon closes the drawer.
 * ↑/↓ move focus between rail buttons.
 */
export function LeftRail() {
  const { pane, open, openPane } = useAppStore(useShallow(st => ({ pane: leftPaneOf(st), open: drawerVisible(st), openPane: st.openPane })));
  const settings = useCommand('settings.open');
  const models = useCommand('models.open');
  const palette = useCommand('palette.open');
  const inspector = useCommand('view.inspector');
  const view = useMainView(v => v.view);
  const idx = PANES.findIndex(p => p.id === pane);
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const btns = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length]!.focus();
  };
  return (
    <nav className={s.rail} aria-label="Sections" onKeyDown={onKeyDown}>
      <div className={s.railGroup} style={{ '--pill-i': idx } as CSSProperties}>
        <span className={s.railPill} data-hidden={open ? undefined : ''} aria-hidden="true" />
        {PANES.map(p => (
          <Tooltip key={p.id} label={p.label} shortcut={p.shortcut} side="right">
            <button
              type="button"
              className={s.railBtn}
              aria-label={p.label}
              aria-current={p.id === pane ? 'page' : undefined}
              aria-expanded={p.id === pane ? open : undefined}
              aria-keyshortcuts={ariaKeys(p.shortcut)}
              data-open={open ? '' : undefined}
              onClick={() => openPane(p.id, { toggle: true })}
            >
              <Icon name={p.icon} size={16} animate />
            </button>
          </Tooltip>
        ))}
        <Tooltip label="Search" shortcut="Mod+K" side="right">
          <button type="button" className={s.railBtn} aria-label="Search" aria-keyshortcuts={ariaKeys('Mod+K')} onClick={() => palette?.run()}>
            <Icon name="search" size={16} animate />
          </button>
        </Tooltip>
        <Tooltip label="Source control" shortcut="Mod+I" side="right">
          <button type="button" className={s.railBtn} aria-label="Source control" aria-keyshortcuts={ariaKeys('Mod+I')} onClick={() => inspector?.run()}>
            <Icon name="branch" size={16} animate />
          </button>
        </Tooltip>
        <Tooltip label="Models" side="right">
          <button type="button" className={s.railBtn} aria-label="Models" aria-current={view === 'models' ? 'page' : undefined} onClick={() => models?.run()}>
            <Icon name="grid" size={16} />
          </button>
        </Tooltip>
      </div>
      <div className={s.railSpacer} />
      <ProfileMenu />
      <Tooltip label="Settings" shortcut="Mod+," side="right">
        <button type="button" className={s.railBtn} aria-label="Settings" aria-keyshortcuts={ariaKeys('Mod+,')} onClick={() => settings?.run()}>
          <Icon name="settings" size={16} animate />
        </button>
      </Tooltip>
    </nav>
  );
}
