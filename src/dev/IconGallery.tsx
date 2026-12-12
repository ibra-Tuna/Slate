import { useState } from 'react';
import { AnimatedIcon } from '../design/icons/AnimatedIcon';
import { Icon } from '../design/icons/Icon';
import { ANIMATED_ICON_NAMES, ANIMATED_META, ICON_NAMES } from '../design/icons/names';

/** Dev-only contact sheet (`vite --mode mock`, open `/#icons`). Every icon, every state. */
export function IconGallery() {
  const [alt, setAlt] = useState(false);
  const [play, setPlay] = useState(0);
  return (
    <div style={{ padding: 16, overflow: 'auto', height: '100vh', color: 'var(--text-primary)', background: 'var(--surface-canvas)' }} data-testid="icon-gallery">
      <p>
        <button type="button" onClick={() => setAlt(a => !a)}>Toggle states ({alt ? 'last' : 'first'})</button>{' '}
        <button type="button" onClick={() => setPlay(p => p + 1)}>Play once icons</button>
      </p>
      <h2>Animated ({ANIMATED_ICON_NAMES.length})</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 8 }}>
        {ANIMATED_ICON_NAMES.map(n => {
          const m = ANIMATED_META[n];
          const state = m.trigger === 'state' ? (alt ? m.states[m.states.length - 1] : m.states[0]) : undefined;
          return (
            <div key={n} className="si-host" style={{ display: 'grid', justifyItems: 'center', gap: 4, padding: 6 }}>
              <AnimatedIcon name={n} size={m.kind === 'pixel' ? 40 : 28} state={state as never} play={play || undefined} />
              <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>{n}</span>
            </div>
          );
        })}
      </div>
      <h2>Static ({ICON_NAMES.length})</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 8 }}>
        {ICON_NAMES.map(n => (
          <div key={n} style={{ display: 'grid', justifyItems: 'center', gap: 4, padding: 6 }}>
            <Icon name={n} size={20} />
            <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>{n}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
