import { comboKeys } from '../lib/shortcuts';
import s from './Kbd.module.css';

/** Key caps for a canonical combo ("Mod+Shift+K"). Decorative unless `accessible` is set. */
export function Kbd({ combo, plain, className, accessible = false }: { combo: string; plain?: boolean; className?: string; accessible?: boolean }) {
  const keys = comboKeys(combo);
  return (
    <kbd
      className={[s.kbd, plain ? s.plain : '', className].filter(Boolean).join(' ')}
      aria-hidden={accessible ? undefined : true}
      aria-label={accessible ? keys.join(' plus ') : undefined}
    >
      {keys.map((k, i) => (
        <span key={i} className={s.key}>{k}</span>
      ))}
    </kbd>
  );
}
