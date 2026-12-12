import { useState } from 'react';
import { isMac } from '../../lib/platform';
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
      {mac ? <div className={s.noControls} /> : <WindowControls />}
    </header>
  );
}
