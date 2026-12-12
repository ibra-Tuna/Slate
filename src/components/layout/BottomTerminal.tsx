import { Activity, type CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Icon } from '../../design/icons/Icon';
import { ariaKeys } from '../../lib/shortcuts';
import { IconButton } from '../../primitives/IconButton';
import { useAppStore } from '../../store/StoreProvider';
import s from './Shell.module.css';

/**
 * Terminal bar (36px, always visible) + collapsible body (grid rows 0fr→1fr; content stays
 * mounted in <Activity>). The PTY and xterm arrive with Task 4.1; Clear/Restart stay disabled.
 */
export function BottomTerminal() {
  const { open, height, toggle } = useAppStore(useShallow(st => ({ open: st.settings.ui.terminalOpen, height: st.terminalHeight, toggle: st.toggleTerminal })));
  return (
    <section
      className={s.terminal}
      aria-label="Terminal"
      data-open={open ? '' : undefined}
      style={{ '--term-open-h': `${height}px` } as CSSProperties}
    >
      <div className={s.termBar}>
        <button type="button" className={s.termToggle} aria-expanded={open} aria-controls="terminal-body" aria-keyshortcuts={ariaKeys('Mod+J')} onClick={toggle}>
          <Icon name="terminal" size={12} />
          <span className={s.termLabel}>TERMINAL</span>
          <span className={s.termMeta}>— not started</span>
        </button>
        <span className={s.termFill} onClick={toggle} aria-hidden="true" />
        <button type="button" className={s.termBtn} disabled>Clear</button>
        <button type="button" className={s.termBtn} disabled>Restart</button>
        <IconButton icon="chevron-down" iconSize={14} size="sm" className={s.termChev} label={open ? 'Collapse terminal' : 'Expand terminal'} shortcut="Mod+J" onClick={toggle} />
      </div>
      <div className={s.termBody} id="terminal-body" inert={!open}>
        <Activity mode={open ? 'visible' : 'hidden'}>
          <div className={s.termBodyInner}>No terminal session yet</div>
        </Activity>
      </div>
    </section>
  );
}
