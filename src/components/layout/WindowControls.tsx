import { useEffect, useState } from 'react';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { isTauri } from '../../lib/platform';
import { windowControls } from '../../lib/window';
import s from './TitleBar.module.css';

/** Minimize / Maximize-Restore / Close, 46×44 (Windows/Linux only; §5.1). */
export function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    let off: (() => void) | undefined;
    let alive = true;
    void windowControls.isMaximized().then(m => alive && setMaximized(m));
    void windowControls.onResized(() => void windowControls.isMaximized().then(m => alive && setMaximized(m)))
      .then(fn => { if (!fn) return; if (alive) off = fn; else fn(); });
    return () => { alive = false; off?.(); };
  }, []);
  return (
    <div className={s.controls} role="group" aria-label="Window">
      <button type="button" className={s.winBtn} aria-label="Minimize" onClick={() => void windowControls.minimize()}>
        <Icon name="window-minimize" size={16} />
      </button>
      <button
        type="button"
        className={s.winBtn}
        aria-label={maximized ? 'Restore' : 'Maximize'}
        onClick={() => void windowControls.toggleMaximize().then(() => windowControls.isMaximized()).then(setMaximized)}
      >
        <AnimatedIcon name="window-toggle" size={16} state={maximized ? 'restore' : 'maximize'} />
      </button>
      <button type="button" className={`${s.winBtn} ${s.close}`} aria-label="Close" onClick={() => void windowControls.close()}>
        <Icon name="window-close" size={16} />
      </button>
    </div>
  );
}
