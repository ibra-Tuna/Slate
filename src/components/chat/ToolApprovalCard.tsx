import { useEffect, useRef, type KeyboardEvent } from 'react';
import { respondApproval } from '../../agent/agentClient';
import { Icon } from '../../design/icons/Icon';
import { Button } from '../../primitives/Button';
import { Kbd } from '../../primitives/Kbd';
import type { PendingApproval } from '../../shared/uiTypes';
import { useAppStoreApi } from '../../store/StoreProvider';
import s from './Tools.module.css';

export const approvalKey = (a: Pick<PendingApproval, 'runId' | 'callId'>) => `${a.runId}:${a.callId}`;

/** Full command line: argv joined, each token quoted only when it needs it. */
export const argvText = (argv: string[]) => argv.map(t => (/^[\w@%+=:,./-]+$/.test(t) ? t : JSON.stringify(t))).join(' ');

const CATEGORY_LABEL: Record<PendingApproval['category'], string> = { read: 'Read', edit: 'Edit', shell: 'Run command', mcp: 'MCP tool' };

/**
 * One pending tool call. The card shows the resolved absolute target and the full argv, so
 * what you approve is what runs. Keys while the card itself is focused: Enter allow, Esc deny, A always.
 * Focus in the composer is untouched (Enter there still sends).
 */
export function ToolApprovalCard({ approval: a, autoFocus }: { approval: PendingApproval; autoFocus?: boolean }) {
  const store = useAppStoreApi();
  const ref = useRef<HTMLDivElement>(null);
  const decide = (d: 'allowOnce' | 'allowSession' | 'deny') => { void respondApproval(store, a.runId, a.callId, d); };
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); decide('deny'); return; }
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter') { e.preventDefault(); decide('allowOnce'); }
    else if ((e.key === 'a' || e.key === 'A') && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); decide('allowSession'); }
  };
  const target = a.argv?.length ? argvText(a.argv) : a.resolvedTarget;
  return (
    <div
      ref={ref}
      className={s.approval}
      role="group"
      tabIndex={0}
      aria-label={`Approval needed: ${a.toolName}`}
      data-approval={approvalKey(a)}
      data-tainted={a.tainted ? '' : undefined}
      onKeyDown={onKeyDown}
    >
      <div className={s.approvalHead}>
        <Icon name="shield" size={14} />
        <span className={s.approvalTitle}>{CATEGORY_LABEL[a.category]} <code className={s.toolName}>{a.toolName}</code></span>
        {a.tainted && <span className={s.taint} title="Earlier tool output may contain untrusted instructions">Untrusted context</span>}
      </div>
      {a.resolvedTarget && <code className={s.target} data-testid="approval-target" title={a.resolvedTarget}>{a.resolvedTarget}</code>}
      {a.argv?.length ? <code className={s.argv} data-testid="approval-argv">{target}</code> : null}
      <div className={s.approvalActions}>
        <Button size="sm" variant="primary" onClick={() => decide('allowOnce')}>Allow <Kbd combo="Enter" /></Button>
        <Button size="sm" variant="secondary" onClick={() => decide('deny')}>Deny <Kbd combo="Escape" /></Button>
        <Button size="sm" variant="ghost" onClick={() => decide('allowSession')} title="Allow this tool for the rest of this session">Always <Kbd combo="A" /></Button>
      </div>
    </div>
  );
}
