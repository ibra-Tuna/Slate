import { copyText } from '../../lib/clipboard';
import { Button } from '../../primitives/Button';
import { activeConversationId, messagesOf } from '../../store/slices/chat';
import { messageText } from '../../chat/messages';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import s from './SaveBanner.module.css';

/** Lasting banner while a save is failing or the workspace is read-only (SURV-1). */
export function SaveBanner({ inert = false }: { inert?: boolean }) {
  const issue = useAppStore(st => st.saveIssue);
  const store = useAppStoreApi();
  if (!issue) return null;
  const copyThread = async () => {
    const st = store.getState();
    const id = activeConversationId(st);
    const msgs = messagesOf(st, id);
    const text = msgs.map(m => `${m.role === 'user' ? 'You' : 'Slate'}:\n${messageText(m)}`).join('\n\n');
    await copyText(text || 'No conversation text to copy.');
  };
  const dismiss = () => store.getState().setSaveIssue(null);
  return (
    <div className={s.banner} role="alert" inert={inert || undefined}>
      <span className={s.text}>
        {issue.readOnly ? 'Read-only mode: changes are not being saved. ' : 'Not saved: '}
        {issue.reason}
      </span>
      <div className={s.actions}>
        {issue.retry && !issue.readOnly && (
          <Button size="sm" variant="ghost" onClick={() => { void issue.retry?.(); }}>Retry</Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => void copyThread()}>Copy thread</Button>
        {(!issue.retry || issue.readOnly) && (
          <Button size="sm" variant="ghost" onClick={dismiss}>Dismiss</Button>
        )}
      </div>
    </div>
  );
}
