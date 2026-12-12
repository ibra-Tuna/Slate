import { Icon } from '../../../design/icons/Icon';
import s from './composer.module.css';

/** Shown over the capsule while files are dragged over the window. */
export function DropOverlay() {
  return (
    <div className={s.drop} data-testid="drop-overlay" aria-hidden="true">
      <Icon name="upload" size={16} /> Drop files to attach
    </div>
  );
}
