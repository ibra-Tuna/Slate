import { m } from 'motion/react';
import { AnimatedIcon } from '../../../design/icons/AnimatedIcon';
import s from './composer.module.css';

/** Shown over the capsule while files are dragged over the window. */
export function DropOverlay() {
  return (
    <m.div
      className={s.drop}
      data-testid="drop-overlay"
      aria-hidden="true"
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
    >
      <AnimatedIcon name="drop-files" size={32} /> Drop files to attach
    </m.div>
  );
}
