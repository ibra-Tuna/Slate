import { useState } from 'react';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { toneOf } from '../../design/themes';
import { rememberThemeOrigin } from '../../design/applyAppearance';
import { useCommand } from '../../lib/CommandsContext';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';
import { isMac } from '../../lib/platform';
import { IconButton } from '../../primitives/IconButton';
import { Tooltip } from '../../primitives/Tooltip';
import { inspectorVisible } from '../../store/slices/layout';
import { useAppStore } from '../../store/StoreProvider';
import { BrandMark } from '../brand/BrandMark';
import { BranchPill } from './BranchPill';
import { ProjectTabs } from './ProjectTabs';
import { TitleMenus } from './TitleMenus';
import { WindowControls } from './WindowControls';
import s from './TitleBar.module.css';

/**
 * 44px frameless title bar (§5.1) on the app ground. Only the bar itself, the tab-strip background and the
 * empty fill carry `data-tauri-drag-region` (Tauri also toggles maximize on their double-click);
 * menus, tabs, the voice pill slot and window controls are not drag regions.
 */
export function TitleBar({ mac = isMac }: { mac?: boolean }) {
  const [menu, setMenu] = useState('');
  return (
    <header className={[s.bar, mac ? s.mac : ''].filter(Boolean).join(' ')} data-tauri-drag-region data-testid="titlebar">
      <div className={s.left}>
        <BrandMark asButton aria-haspopup="menu" aria-expanded={menu === 'file'} onClick={() => setMenu(menu === 'file' ? '' : 'file')} />
        <TitleMenus value={menu} onValueChange={setMenu} />
        <BranchPill />
      </div>
      <ProjectTabs />
      <div className={s.drag} data-tauri-drag-region data-testid="drag-fill" />
      <div className={s.voice} data-slot="voice-pill" />
      <ThemeToggle />
      <InspectorToggle />
      <span className={s.divider} aria-hidden="true" />
      {mac ? <div className={s.noControls} /> : <WindowControls />}
    </header>
  );
}

function InspectorToggle() {
  const open = useAppStore(st => inspectorVisible(st));
  const toggle = useAppStore(st => st.toggleInspector);
  return (
    <IconButton
      className={s.themeToggle}
      icon="panel-right"
      iconNode={<AnimatedIcon name="panel-right-toggle" size={15} state={open ? 'open' : 'closed'} />}
      size="sm"
      label="Toggle inspector"
      shortcut="Mod+I"
      pressed={open}
      onClick={toggle}
    />
  );
}

/** Light / dark switch: the moon morphs into the sun (`theme-toggle`, state = current tone). */
function ThemeToggle() {
  const theme = useResolvedTheme();
  const tone = toneOf(theme);
  const cmd = useCommand('theme.toggle');
  const label = tone === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
  return (
    <Tooltip label={label} side="bottom">
      <IconButton
        className={s.themeToggle}
        icon={tone === 'dark' ? 'moon' : 'sun'}
        iconNode={<AnimatedIcon name="theme-toggle" size={15} state={tone} />}
        size="sm"
        label={label}
        onClick={e => { rememberThemeOrigin(e.currentTarget); cmd?.run(); }}
      />
    </Tooltip>
  );
}
