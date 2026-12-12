import { useEffect, useState } from 'react';
import { BRAND } from '../../design/brand';
import { Wordmark } from './Wordmark';
import s from './Brand.module.css';

/**
 * ≤600 ms boot: the wordmark cascades in, then fades. Any key or click skips it.
 * Not rendered at all under reduced motion (§5.9 #7).
 */
export function BootSplash({ reduced, onDone }: { reduced: boolean; onDone?: () => void }) {
  const [phase, setPhase] = useState<'in' | 'out' | 'gone'>(reduced ? 'gone' : 'in');
  useEffect(() => {
    if (phase === 'gone') { onDone?.(); return; }
    const t = setTimeout(() => setPhase(phase === 'in' ? 'out' : 'gone'), phase === 'in' ? 420 : 180);
    const skip = () => setPhase('gone');
    window.addEventListener('keydown', skip, { once: true });
    window.addEventListener('pointerdown', skip, { once: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', skip);
      window.removeEventListener('pointerdown', skip);
    };
  }, [phase, onDone]);
  if (phase === 'gone') return null;
  return (
    <div className={s.boot} data-phase={phase} aria-hidden="true">
      <Wordmark height={44} animated className={s.bootWord} label={BRAND.wordmark} />
    </div>
  );
}
