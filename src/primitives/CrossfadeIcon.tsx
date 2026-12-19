import { AnimatePresence, m } from 'motion/react';
import { Icon, type IconName } from '../design/icons/Icon';
import s from './CrossfadeIcon.module.css';

/** Same-slot icon swap: old icon blurs out while the new one blurs in (fades only in reduce mode). */
export function CrossfadeIcon({ name, size = 14, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <span className={[s.wrap, className].filter(Boolean).join(' ')} style={{ width: size, height: size }} aria-hidden="true">
      <AnimatePresence initial={false} mode="sync">
        <m.span
          key={name}
          className={s.layer}
          data-anim
          initial={{ opacity: 0, filter: 'blur(4px)', scale: 0.85 }}
          animate={{ opacity: 1, filter: 'blur(0px)', scale: 1 }}
          exit={{ opacity: 0, filter: 'blur(4px)', scale: 0.85 }}
        >
          <Icon name={name} size={size} />
        </m.span>
      </AnimatePresence>
    </span>
  );
}
