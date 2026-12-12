import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { activeModelOf } from '../../store/slices/models';
import { parseCloudModel } from '../../store/slices/cloud';
import { isBusy, streamOf } from '../../store/slices/stream';
import { useAppStore } from '../../store/StoreProvider';
import s from './Message.module.css';

/** Chat header pill: state glyph (loader while streaming), thread title and the model name in mono. */
export function ChatHeader({ title }: { title: string }) {
  const busy = useAppStore(st => isBusy(streamOf(st, st.activeTabId)));
  const model = useAppStore(activeModelOf);
  const label = model ? (parseCloudModel(model)?.model ?? model) : null;
  return (
    <div className={s.headPill} data-testid="chat-header" data-busy={busy ? '' : undefined}>
      <span className={s.headGlyph} aria-hidden="true">
        {busy ? <AnimatedIcon name="loader-ring" size={14} /> : <Icon name="chat" size={14} />}
      </span>
      <span className={s.headTitle}>{title}</span>
      {label && <><span className={s.headDot} aria-hidden="true">·</span><span className={s.headModel}>{label}</span></>}
    </div>
  );
}
