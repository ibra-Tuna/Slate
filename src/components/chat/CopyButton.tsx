import { useEffect, useRef, useState } from 'react';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { copyText } from '../../lib/clipboard';
import s from './Message.module.css';

/**
 * Copy with the `copy-check` state icon (sheets fold, a check draws) and a 2 s "Copied" hold.
 * `text` is read at click time so streaming content is never stale.
 */
export function CopyButton({ text, label = 'Copy', className, compact }: { text: () => string; label?: string; className?: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <button
      type="button"
      className={[s.act, compact ? s.actCompact : '', copied ? 'pulse-confirm' : '', className].filter(Boolean).join(' ')}
      data-copied={copied ? '' : undefined}
      data-anim={copied ? '' : undefined}
      aria-label={copied ? 'Copied' : label}
      onClick={async () => {
        const ok = await copyText(text());
        if (!ok) return;
        setCopied(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 2000);
      }}
    >
      <AnimatedIcon name="copy-check" size={13} state={copied ? 'copied' : 'idle'} />
      <span className={s.actLabel} aria-hidden="true">{copied ? 'Copied' : label}</span>
    </button>
  );
}
