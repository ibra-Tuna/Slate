import { useState } from 'react';
import { AnimatedIcon } from '../design/icons/AnimatedIcon';
import { Icon } from '../design/icons/Icon';
import { ANIMATED_ICON_NAMES, ANIMATED_META, ICON_NAMES } from '../design/icons/names';
import s from './IconGallery.module.css';

/** Dev-only contact sheet (`vite --mode mock`, open `/#icons`). Every icon, every state. */
export function IconGallery() {
  const [alt, setAlt] = useState(false);
  const [play, setPlay] = useState(0);
  return (
    <div className={s.page} data-testid="icon-gallery">
      <p>
        <button type="button" onClick={() => setAlt(a => !a)}>Toggle states ({alt ? 'last' : 'first'})</button>{' '}
        <button type="button" onClick={() => setPlay(p => p + 1)}>Play once icons</button>
      </p>
      <h2>Animated ({ANIMATED_ICON_NAMES.length})</h2>
      <div className={s.grid}>
        {ANIMATED_ICON_NAMES.map(n => {
          const m = ANIMATED_META[n];
          const state = m.trigger === 'state' ? (alt ? m.states[m.states.length - 1] : m.states[0]) : undefined;
          return (
            <div key={n} className={`si-host ${s.cell}`}>
              <AnimatedIcon name={n} size={m.kind === 'pixel' ? 40 : 28} state={state as never} play={play || undefined} />
              <span className={s.name}>{n}</span>
            </div>
          );
        })}
      </div>
      <h2>Static ({ICON_NAMES.length})</h2>
      <div className={s.grid}>
        {ICON_NAMES.map(n => (
          <div key={n} className={s.cell}>
            <Icon name={n} size={20} />
            <span className={s.name}>{n}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
