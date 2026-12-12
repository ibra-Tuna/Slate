import { useEffect, useRef, type KeyboardEvent } from 'react';
import { chatControllerFor } from '../../chat/chatController';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { composerOf } from '../../store/slices/composer';
import { isBusy, streamOf } from '../../store/slices/stream';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { ModelPicker } from './ModelPicker';
import s from './Composer.module.css';

/** Composer: Enter sends, Shift+Enter inserts a newline, Stop replaces Send while a reply streams. */
export function PromptCapsule() {
  const store = useAppStoreApi();
  const tabId = useAppStore(st => st.activeTabId);
  const draft = useAppStore(st => composerOf(st, st.activeTabId).draft);
  const queued = useAppStore(st => composerOf(st, st.activeTabId).queued);
  const busy = useAppStore(st => isBusy(streamOf(st, st.activeTabId)));
  const ref = useRef<HTMLTextAreaElement>(null);
  const ctl = chatControllerFor(store);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  if (!tabId) return null;
  const canSend = draft.trim().length > 0;
  const submit = () => { if (canSend) ctl.send(tabId); };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
    else if (e.key === 'Escape' && busy) { e.preventDefault(); ctl.stop(tabId); }
  };

  return (
    <div className={s.wrap}>
      <div className={s.capsule} data-has-value={canSend ? '' : undefined}>
        {queued && <div className={s.queued}>Queued: {queued.text}</div>}
        <label htmlFor="composer-input" className="sr-only">Message Slate</label>
        <textarea
          id="composer-input" ref={ref} className={s.input} rows={1} value={draft}
          placeholder="Ask Slate…" aria-keyshortcuts="Enter"
          onChange={e => store.getState().setDraft(tabId, e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className={s.bar}>
          <ModelPicker />
          <span className={s.hint} aria-hidden="true">Enter to send · Shift+Enter for newline</span>
          {busy ? (
            <button type="button" className={s.send} data-mode="stop" aria-label="Stop" onClick={() => ctl.stop(tabId)}>
              <AnimatedIcon name="send-stop" size={16} state="stop" />
            </button>
          ) : (
            <button type="button" className={s.send} aria-label="Send" disabled={!canSend} onClick={submit}>
              <AnimatedIcon name="send-stop" size={16} state="send" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
