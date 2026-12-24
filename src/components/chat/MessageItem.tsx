import { memo, Suspense, useState } from 'react';
import { m as M } from 'motion/react';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { lazyPreload } from '../../lib/lazyPreload';
import type { ChatMessage, MessageBlock } from '../../shared/bindings';

type ResultBlock = Extract<MessageBlock, { type: 'toolResult' }>;
import { messageText, variantCount } from '../../chat/messages';
import { parseCloudModel } from '../../store/slices/cloud';
import { VariantSwitcher } from './VariantSwitcher';
import { CopyButton } from './CopyButton';
import { ThinkingBlock } from './blocks/ThinkingBlock';
import { ErrorBlock } from './blocks/ErrorBlock';
import { ToolCallBlock, preloadToolApprovalCard } from './ToolCallBlock';
import { InlineDiff } from './InlineDiff';
import { MessageEditor } from './composer/MessageEditor';
import s from './Message.module.css';

const MarkdownLazy = lazyPreload(() => import('./markdown/Markdown'));
const Markdown = MarkdownLazy.Component;
export const preloadMessageMarkdown = () => Promise.all([MarkdownLazy.preload(), preloadToolApprovalCard()]);

export interface MessageItemProps {
  message: ChatMessage;
  streaming: boolean;
  /** Last two turns skip `content-visibility` so a growing reply never gets size-contained. */
  live?: boolean;
  onRetry: (id: string) => void;
  onContinue: (id: string) => void;
  editing?: boolean;
  canEdit?: boolean;
  onEdit?: (id: string) => void;
  onSaveEdit?: (id: string, text: string) => void;
  onCancelEdit?: () => void;
  onVariant?: (id: string, index: number) => void;
  /** Variant switching is refused while a reply streams. */
  busy?: boolean;
}

/** One transcript turn. Memoized by message identity: only the streaming message re-renders per frame. */
export const MessageItem = memo(function MessageItem({ message: m, streaming, live, onRetry, onContinue, editing, canEdit, onEdit, onSaveEdit, onCancelEdit, onVariant, busy }: MessageItemProps) {
  const text = messageText(m);
  const shownModel = m.model ? (parseCloudModel(m.model)?.model ?? m.model) : null;
  const versions = onVariant && m.variants.length > 1
    ? <VariantSwitcher index={m.activeVariant} count={variantCount(m)} noun={m.role === 'user' ? 'Message' : 'Reply'} disabled={busy || streaming} onSelect={i => onVariant(m.id, i)} />
    : null;
  if (m.role === 'user') {
    const attachments = m.blocks.filter((b): b is Extract<MessageBlock, { type: 'imageAttachment' }> => b.type === 'imageAttachment');
    return (
      <M.article
        className={`${s.msg} ${s.user}`}
        aria-label="You"
        data-role="user"
        data-live={live ? '' : undefined}
        data-copy={text}
        data-copy-label="message"
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
      >
        {editing && onSaveEdit && onCancelEdit
          ? <MessageEditor initial={text} onSave={v => onSaveEdit(m.id, v)} onCancel={onCancelEdit} />
          : (
            <div className={s.userBubble}>
              {attachments.length > 0 && (
                <div className={s.attachments} aria-label="Attachments">
                  {attachments.map(a => (
                    <span key={a.id} className={s.attachmentChip} title={a.fileName}>
                      <Icon name="paperclip" size={12} />
                      <span className={s.attachmentName}>{a.fileName}</span>
                    </span>
                  ))}
                </div>
              )}
              {text}
            </div>
          )}
        {!editing && (
          <div className={`${s.actions} ${s.actionsUser}`}>
            {versions}
            <CopyButton text={() => text} label="Copy message" compact />
            {canEdit && onEdit && <button type="button" className={`${s.act} ${s.actCompact}`} aria-label="Edit message" onClick={() => onEdit(m.id)}><Icon name="pencil" size={13} animate /><span className={s.actLabel} aria-hidden="true">Edit</span></button>}
          </div>
        )}
      </M.article>
    );
  }
  const thinking = m.blocks.filter(b => b.type === 'thinking');
  const hasTools = m.blocks.some(b => b.type === 'toolCall' || b.type === 'fileDiff');
  const empty = !text && thinking.length === 0 && !hasTools;
  return (
    <M.article
      className={`${s.msg} ${s.assistant}`}
      aria-label="Slate"
      data-role="assistant"
      data-live={live ? '' : undefined}
      data-status={streaming ? 'streaming' : m.status}
      data-copy={text}
      data-copy-label="reply"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
    >
      <div className={s.who}>
        <span className={s.whoName}>Slate</span>
        {m.model && <><span aria-hidden="true" className={s.whoDot}>·</span><span className={s.whoModel}>{shownModel}</span></>}
      </div>
      <div className={s.body}>
        {m.blocks.map(b => b.type === 'thinking'
          ? <ThinkingBlock key={b.id} content={b.content} isComplete={b.isComplete} durationMs={b.durationMs} />
          : null)}
        {hasTools ? m.blocks.map(b => {
          if (b.type === 'toolCall') return <ToolCallBlock key={b.id} call={b} result={m.blocks.find((r): r is ResultBlock => r.type === 'toolResult' && r.callId === b.callId)} />;
          if (b.type === 'fileDiff') return <InlineDiff key={b.id} changeId={b.changeId} filePath={b.filePath} hunks={b.hunks} />;
          if (b.type === 'text' && b.content) return (
            <Suspense key={b.id} fallback={<div className={s.plain}>{b.content}</div>}>
              <Markdown content={b.content} streaming={streaming} />
            </Suspense>
          );
          return null;
        }) : text && (
          <Suspense fallback={<div className={s.plain}>{text}</div>}>
            <Markdown content={text} streaming={streaming} />
          </Suspense>
        )}
        {streaming && empty && <span className={s.status} data-state="waiting">Waiting for the model…</span>}
        {m.status === 'stopped' && <span className={s.status} data-state="stopped">Stopped</span>}
        {m.status === 'error' && <ErrorBlock error={m.error} onRetry={() => onRetry(m.id)} />}
      </div>
      {(versions || (!streaming && (text || m.status === 'stopped' || m.status === 'complete'))) && (
        <div className={`${s.actions} ${s.actionChips}`} role="group" aria-label="Reply actions">
          {versions}
          {!streaming && text && <CopyButton text={() => text} label="Copy reply" compact />}
          {!streaming && m.status === 'stopped' && <button type="button" className={`${s.act} ${s.actCompact}`} onClick={() => onContinue(m.id)}><Icon name="play" size={13} /><span className={s.actLabel}>Continue</span></button>}
          {!streaming && m.status !== 'error' && <button type="button" className={`${s.act} ${s.actCompact}`} aria-label="Regenerate" title="Regenerate" onClick={() => onRetry(m.id)}><Icon name="refresh" size={13} animate /></button>}
          {!streaming && text && <Rating />}
        </div>
      )}
    </M.article>
  );
});

/** Local-only thumbs: remembers the choice for this view, sends nothing anywhere. */
function Rating() {
  const [v, setV] = useState<'up' | 'down' | null>(null);
  return (
    <>
      <button type="button" className={`${s.act} ${s.actCompact}`} aria-label="Good reply" title="Good reply" aria-pressed={v === 'up'} data-on={v === 'up' ? '' : undefined} onClick={() => setV(v === 'up' ? null : 'up')}><AnimatedIcon name="thumb-toggle" size={13} state={v === 'up' ? 'on' : 'off'} /></button>
      <button type="button" className={`${s.act} ${s.actCompact}`} aria-label="Poor reply" title="Poor reply" aria-pressed={v === 'down'} data-on={v === 'down' ? '' : undefined} onClick={() => setV(v === 'down' ? null : 'down')}><Icon name="thumbs-down" size={13} /></button>
    </>
  );
}
