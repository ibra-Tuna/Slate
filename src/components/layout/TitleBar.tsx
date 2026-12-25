import { useLayoutEffect, useState } from 'react';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { isMac } from '../../lib/platform';
import { IconButton } from '../../primitives/IconButton';
import { inspectorVisible } from '../../store/slices/layout';
import { useAppStore } from '../../store/StoreProvider';
import { BrandMark } from '../brand/BrandMark';
import { VoicePill } from '../voice/VoicePill';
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
export function TitleBar({ mac = isMac, inert = false }: { mac?: boolean; inert?: boolean }) {
  const [menu, setMenu] = useState('');
  // Hand over from the static boot title bar in the same frame the React shell appears.
  useLayoutEffect(() => { document.getElementById('slate-titlebar')?.remove(); }, []);
  return (
    <header className={[s.bar, mac ? s.mac : ''].filter(Boolean).join(' ')} data-tauri-drag-region data-testid="titlebar" inert={inert || undefined}>
      <div className={s.left}>
        <span className={s.brandSlot}><BrandMark /></span>
        <TitleMenus value={menu} onValueChange={setMenu} />
        <BranchPill />
      </div>
      <ProjectTabs />
      <div className={s.drag} data-tauri-drag-region data-testid="drag-fill" />
      <div className={s.right}>
        <div className={s.voice} data-slot="voice-pill"><VoicePill /></div>
        <InspectorToggle />
        <span className={s.divider} aria-hidden="true" />
        {mac ? <div className={s.noControls} /> : <WindowControls />}
      </div>
    </header>
  );
}

/** Inspector switch lives in the title bar, beside the window controls. */
function InspectorToggle() {
  const open = useAppStore(st => inspectorVisible(st));
  const toggle = useAppStore(st => st.toggleInspector);
  return (
    <IconButton
      icon="panel-right"
      iconNode={<AnimatedIcon name="panel-right-toggle" size={18} state={open ? 'open' : 'closed'} />}
      size="sm"
      label="Toggle inspector"
      shortcut="Mod+I"
      pressed={open}
      onClick={toggle}
    />
  );
}
