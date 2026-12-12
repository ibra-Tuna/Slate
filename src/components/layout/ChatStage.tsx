import { forwardRef } from 'react';
import { BRAND } from '../../design/brand';
import { Kbd } from '../../primitives/Kbd';
import { Wordmark } from '../brand/Wordmark';
import { useAppStore } from '../../store/StoreProvider';
import s from './Shell.module.css';

/**
 * Center stage placeholder: transparent chat header + the empty state. Task 1.4 mounts
 * MessageList and PromptCapsule here (the skip link targets this region until then).
 */
export const ChatStage = forwardRef<HTMLElement>(function ChatStage(_, ref) {
  const title = useAppStore(st => st.tabs.find(t => t.id === st.activeTabId)?.title ?? BRAND.name);
  return (
    <main ref={ref} className={s.center} aria-label="Chat" id="chat-main" tabIndex={-1}>
      <div className={s.chatHead}>
        <span className={s.threadTitle}>{title}</span>
      </div>
      <div className={s.stage}>
        <Wordmark height={36} className={s.hero} label={BRAND.wordmark} />
        <p className={s.heroText}>A local-first workspace. Open a project, then ask Karen to read, edit and run it, with every change reviewable.</p>
        <div className={s.heroKeys}>
          <span className={s.heroKey}><Kbd combo="Mod+K" /> Commands</span>
          <span className={s.heroKey}><Kbd combo="Mod+B" /> Threads</span>
          <span className={s.heroKey}><Kbd combo="Mod+I" /> Inspector</span>
          <span className={s.heroKey}><Kbd combo="Mod+J" /> Terminal</span>
        </div>
      </div>
    </main>
  );
});
