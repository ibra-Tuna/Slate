import { m } from 'motion/react';
import { Icon } from '../../../design/icons/Icon';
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
      <Icon name="upload" size={16} /> Drop files to attach
    </m.div>
  );
}
