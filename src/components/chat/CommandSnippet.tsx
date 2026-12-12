import { CopyButton } from './CopyButton';
import s from './Message.module.css';

/** A shell command the user can copy (first-run hints, daemon-down errors). */
export function CommandSnippet({ command, label }: { command: string; label?: string }) {
  return (
    <span className={s.cmd}>
      <code>{command}</code>
      <CopyButton text={() => command} label={label ?? 'Copy'} compact />
    </span>
  );
}
