import { comboKeys } from '../lib/shortcuts';
import s from './Kbd.module.css';

/** Key caps for a canonical combo ("Mod+Shift+K"). Decorative: pair it with text or aria-keyshortcuts. */
export function Kbd({ combo, plain, className }: { combo: string; plain?: boolean; className?: string }) {
  return (
    <kbd className={[s.kbd, plain ? s.plain : '', className].filter(Boolean).join(' ')} aria-hidden="true">
      {comboKeys(combo).map((k, i) => (
        <span key={i} className={s.key}>{k}</span>
      ))}
    </kbd>
  );
}
