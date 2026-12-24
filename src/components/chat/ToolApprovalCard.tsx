import { useEffect, useRef, type KeyboardEvent } from 'react';
import { m } from 'motion/react';
import { respondApproval } from '../../agent/agentClient';
import { Icon } from '../../design/icons/Icon';
import { Button } from '../../primitives/Button';
import { Kbd } from '../../primitives/Kbd';
import type { ApprovalDecision } from '../../shared/bindings';
import type { PendingApproval } from '../../shared/uiTypes';
import { useAppStoreApi } from '../../store/StoreProvider';
import s from './Tools.module.css';

export const approvalKey = (a: Pick<PendingApproval, 'runId' | 'callId'>) => `${a.runId}:${a.callId}`;

/** Full command line: argv joined, each token quoted only when it needs it. */
export const argvText = (argv: string[]) => argv.map(t => (/^[\w@%+=:,./-]+$/.test(t) ? t : JSON.stringify(t))).join(' ');

const INTENT: Record<PendingApproval['category'], string> = { read: 'Read a file', edit: 'Edit a file', shell: 'Run a command', mcp: 'Call an MCP tool', system: 'Perform an OS action' };

/**
 * One pending tool call. The card shows the resolved absolute target and the full argv, so
 * what you approve is what runs. Keys while the card itself is focused: Enter approve, Esc deny, A session.
 * Focus in the composer is untouched (Enter there still sends).
 */
export function ToolApprovalCard({ approval: a, autoFocus, onDecide }: { approval: PendingApproval; autoFocus?: boolean; onDecide?: (decision: ApprovalDecision) => void }) {
  const store = useAppStoreApi();
  const ref = useRef<HTMLDivElement>(null);
  const decide = (d: ApprovalDecision) => { onDecide?.(d); void respondApproval(store, a.runId, a.callId, d); };
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); decide('deny'); return; }
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter') { e.preventDefault(); decide('allowOnce'); }
    else if ((e.key === 'a' || e.key === 'A') && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); decide('allowSession'); }
  };
  const target = a.argv?.length ? argvText(a.argv) : a.resolvedTarget;
  const p = (v: string | null | undefined) => (v ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const root = p(store.getState().tabs.find(t => t.id === a.tabId)?.workspaceRoot);
  // Persistent "Always" is only offered for safe open actions and create_folder inside the workspace.
  const ext = (a.resolvedTarget ?? '').match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? '';
  const risky = /^(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|scr|pif|lnk|reg|jar|hta|cpl|sh|bash|zsh|py|pyw|rb|pl|php|appimage|desktop|command|app|url|inf)$/.test(ext);
  const canAlways = a.category === 'system' && (
    (a.toolName === 'open_app' && a.argv?.length === 1) ||
    (a.toolName === 'open_path' && !!a.resolvedTarget && !risky) ||
    (a.toolName === 'create_folder' && !!root && p(a.resolvedTarget).startsWith(`${root}/`))
  );
  return (
    <m.div
      ref={ref}
      layout
      className={s.approval}
      role="group"
      tabIndex={0}
      aria-label={`Approval needed: ${a.toolName}`}
      data-approval={approvalKey(a)}
      data-tainted={a.tainted ? '' : undefined}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.98 }}
      onKeyDown={onKeyDown}
    >
      <div className={s.approvalHead}>
        <Icon name="shield" size={14} />
        <span className={s.approvalTitle}>{INTENT[a.category]}</span>
        {a.tainted && <span className={s.taint} title="Earlier tool output may contain untrusted instructions">Untrusted context</span>}
      </div>
      {(a.resolvedTarget || a.argv?.length) && (
        <div className={s.approvalContext}>
          {a.resolvedTarget && <code className={s.target} data-testid="approval-target" title={a.resolvedTarget}>{a.resolvedTarget}</code>}
          {a.argv?.length ? <code className={s.argv} data-testid="approval-argv">{target}</code> : null}
        </div>
      )}
      <div className={s.approvalActions}>
        {canAlways && (
          <Button size="sm" variant="ghost" className={s.secondaryBtn} onClick={() => decide('allowAlways')} title="Always allow this exact action and target">Always</Button>
        )}
        <Button size="sm" variant="ghost" className={s.secondaryBtn} onClick={() => decide('allowSession')} title={a.category === 'system' ? 'Allow this exact action and target for this session' : 'Allow this tool for the rest of this session'}>Session <Kbd combo="A" /></Button>
        <Button size="sm" variant="ghost" className={s.secondaryBtn} onClick={() => decide('deny')}>Deny <Kbd combo="Escape" /></Button>
        <Button size="sm" variant="primary" className={s.approveBtn} onClick={() => decide('allowOnce')}>Approve <Kbd combo="Enter" /></Button>
      </div>
    </m.div>
  );
}
