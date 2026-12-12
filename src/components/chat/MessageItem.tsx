import { lazy, memo, Suspense } from 'react';
import type { ChatMessage } from '../../shared/bindings';
import { messageText } from '../../chat/messages';
import { CopyButton } from './CopyButton';
import { ThinkingBlock } from './blocks/ThinkingBlock';
import { ErrorBlock } from './blocks/ErrorBlock';
import { Button } from '../../primitives/Button';
import { MessageEditor } from './composer/MessageEditor';
import s from './Message.module.css';

const Markdown = lazy(() => import('./markdown/Markdown'));

export interface MessageItemProps {
  message: ChatMessage;
  streaming: boolean;
  onRetry: (id: string) => void;
  onContinue: (id: string) => void;
  editing?: boolean;
  canEdit?: boolean;
  onEdit?: (id: string) => void;
  onSaveEdit?: (id: string, text: string) => void;
  onCancelEdit?: () => void;
}

/** One transcript turn. Memoized by message identity: only the streaming message re-renders per frame. */
export const MessageItem = memo(function MessageItem({ message: m, streaming, onRetry, onContinue, editing, canEdit, onEdit, onSaveEdit, onCancelEdit }: MessageItemProps) {
  const text = messageText(m);
  if (m.role === 'user') {
    return (
      <article className={`${s.msg} ${s.user}`} aria-label="You" data-role="user">
        {editing && onSaveEdit && onCancelEdit
          ? <MessageEditor initial={text} onSave={v => onSaveEdit(m.id, v)} onCancel={onCancelEdit} />
          : <div className={s.userBubble}>{text}</div>}
        {!editing && (
          <div className={s.actions}>
            <CopyButton text={() => text} label="Copy message" compact />
            {canEdit && onEdit && <Button variant="ghost" size="sm" icon="pencil" aria-label="Edit message" onClick={() => onEdit(m.id)}>Edit</Button>}
          </div>
        )}
      </article>
    );
  }
  const thinking = m.blocks.filter(b => b.type === 'thinking');
  const empty = !text && thinking.length === 0;
  return (
    <article className={`${s.msg} ${s.assistant}`} aria-label="Slate" data-role="assistant" data-status={streaming ? 'streaming' : m.status}>
      <div className={s.who}>
        <span className={s.whoName}>slate.</span>
        {m.model && <span>{m.model}</span>}
      </div>
      <div className={s.body}>
        {m.blocks.map(b => b.type === 'thinking'
          ? <ThinkingBlock key={b.id} content={b.content} isComplete={b.isComplete} durationMs={b.durationMs} />
          : null)}
        {text && (
          <Suspense fallback={<div className={s.plain}>{text}</div>}>
            <Markdown content={text} streaming={streaming} />
          </Suspense>
        )}
        {streaming && empty && <span className={s.status}>Waiting for the model…</span>}
        {m.status === 'stopped' && <span className={s.status}>Stopped</span>}
        {m.status === 'error' && <ErrorBlock error={m.error} onRetry={() => onRetry(m.id)} />}
      </div>
      {!streaming && (text || m.status === 'stopped') && (
        <div className={s.actions}>
          {text && <CopyButton text={() => text} label="Copy reply" />}
          {m.status === 'stopped' && <Button variant="ghost" size="sm" onClick={() => onContinue(m.id)}>Continue</Button>}
          {m.status !== 'error' && <Button variant="ghost" size="sm" icon="refresh" onClick={() => onRetry(m.id)}>Regenerate</Button>}
        </div>
      )}
    </article>
  );
});
