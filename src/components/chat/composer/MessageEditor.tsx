import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '../../../primitives/Button';
import { useAppStore } from '../../../store/StoreProvider';
import s from './composer.module.css';

export interface MessageEditorProps { initial: string; onSave: (text: string) => void; onCancel: () => void }

/** Inline edit box for a user message: Enter or Ctrl/Cmd+Enter (per Settings) resends, Esc cancels. */
export function MessageEditor({ initial, onSave, onCancel }: MessageEditorProps) {
  const [text, setText] = useState(initial);
  const sendKey = useAppStore(st => st.settings.ui.sendKey);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = ref.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, []);
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
    else if (e.key === 'Enter' && !e.shiftKey) {
      // CODE-57: the inline editor follows the same send-key setting as the message box.
      const mod = e.metaKey || e.ctrlKey;
      if (sendKey === 'ctrlEnter' ? mod : true) { e.preventDefault(); onSave(text); }
    }
  };
  const changed = text.trim() !== initial.trim() && text.trim().length > 0;
  return (
    <div className={s.edit} data-testid="message-editor">
      <textarea ref={ref} className={s.editInput} aria-label="Edit message" value={text} onChange={e => setText(e.target.value)} onKeyDown={onKey} rows={3} />
      <div className={s.editRow}>
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" size="sm" disabled={!changed} onClick={() => onSave(text)}>Save &amp; resend</Button>
      </div>
    </div>
  );
}
