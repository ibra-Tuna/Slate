import { useState } from 'react';
import type { ThemeId } from '../../shared/uiTypes';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { toneOf } from '../../design/themes';
import { useCommand } from '../../lib/CommandsContext';
import { isMac } from '../../lib/platform';
import { IconButton } from '../../primitives/IconButton';
import { useAppStore } from '../../store/StoreProvider';
import { BrandMark } from '../brand/BrandMark';
import { ProjectTabs } from './ProjectTabs';
import { TitleMenus } from './TitleMenus';
import { WindowControls } from './WindowControls';
import s from './TitleBar.module.css';

/**
 * 44px frameless title bar (§5.1). Only the bar itself, the tab-strip background and the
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
      </div>
      <ProjectTabs />
      <div className={s.drag} data-tauri-drag-region data-testid="drag-fill" />
      <div className={s.center} data-slot="voice-pill" />
      <ThemeToggle />
      {mac ? <div className={s.noControls} /> : <WindowControls />}
    </header>
  );
}

/** Light / dark switch: the moon morphs into the sun (`theme-toggle`, state = current tone). */
function ThemeToggle() {
  const tone = useAppStore(st => toneOf(st.settings.appearance.theme as ThemeId));
  const cmd = useCommand('theme.toggle');
  const label = tone === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
  return (
    <IconButton
      className={s.themeToggle}
      icon={tone === 'dark' ? 'moon' : 'sun'}
      iconNode={<AnimatedIcon name="theme-toggle" size={15} state={tone} />}
      size="sm"
      label={label}
      onClick={() => cmd?.run()}
    />
  );
}
