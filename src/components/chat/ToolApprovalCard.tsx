import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { m } from 'motion/react';
import { respondApproval } from '../../agent/agentClient';
import { focusOldestApproval } from '../../lib/approvalFocus';
import { hasHiddenChars, revealHiddenChars } from '../../lib/visibleText';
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
  const [focused, setFocused] = useState(false);
  const decide = (d: ApprovalDecision, viaKey = false) => {
    onDecide?.(d);
    void respondApproval(store, a.runId, a.callId, d);
    if (viaKey) {
      // Keyboard users move straight to the next waiting card, or back to the composer (UI-40).
      requestAnimationFrame(() => {
        const next = store.getState().approvals.find(x => x.tabId === a.tabId);
        if (next) void focusOldestApproval(store, next);
        else document.getElementById('composer-input')?.focus();
      });
    }
  };
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); decide('deny', true); return; }
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter') { e.preventDefault(); decide('allowOnce', true); }
    else if (sessionAllowed && (e.key === 'a' || e.key === 'A') && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); decide('allowSession', true); }
  };
  const targetRaw = a.argv?.length ? argvText(a.argv) : a.resolvedTarget;
  const target = revealHiddenChars(targetRaw ?? '');
  // Show the proposed edit before the buttons (CODE-4). Arguments use the Rust tool names.
  let args: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(a.argumentsJson || '{}');
    if (parsed && typeof parsed === 'object') args = parsed as Record<string, unknown>;
  } catch { /* invalid arguments are shown as an empty preview */ }
  const oldText = typeof args.old_string === 'string' ? args.old_string : null;
  const newText = typeof args.new_string === 'string' ? args.new_string : null;
  const writeContent = typeof args.content === 'string' ? args.content : null;
  const editPreview = a.toolName === 'edit_file' && (oldText !== null || newText !== null);
  const writePreview = a.toolName === 'write_file' && writeContent !== null;
  const sessionAllowed = !a.checkpointFailed && a.category !== 'shell';
  const containsHidden = hasHiddenChars([a.resolvedTarget ?? '', a.argv?.join(' ') ?? '', a.argumentsJson].join(' '));
  const p = (v: string | null | undefined) => (v ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const root = p(store.getState().tabs.find(t => t.id === a.tabId)?.workspaceRoot);
  // Persistent "Always" is only offered for safe open actions and create_folder inside the workspace;
  // Rust computes the decision (SEC-22) and the local check is only a fallback for older payloads.
  const ext = (a.resolvedTarget ?? '').match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? '';
  const risky = /^(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|scr|pif|lnk|reg|jar|hta|cpl|sh|bash|zsh|py|pyw|rb|pl|php|appimage|desktop|command|app|url|inf)$/.test(ext);
  const canAlways = a.canAlways ?? (a.category === 'system' && (
    (a.toolName === 'open_app' && a.argv?.length === 1) ||
    (a.toolName === 'open_path' && !!a.resolvedTarget && !risky) ||
    (a.toolName === 'create_folder' && !!root && p(a.resolvedTarget).startsWith(`${root}/`))
  ));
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
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <div className={s.approvalHead}>
        <Icon name="shield" size={14} />
        <span className={s.approvalTitle}>{a.checkpointFailed ? 'Automatic restore point failed' : INTENT[a.category]}</span>
        {containsHidden && !a.checkpointFailed && <span className={s.hiddenWarn} role="status">Contains hidden characters</span>}
        {a.tainted && <span className={s.taint} title="Earlier tool output may contain untrusted instructions">Untrusted context</span>}
      </div>
      {a.checkpointFailed && (
        <div className={s.approvalContext}>
          <code className={s.target}>{a.checkpointReason || 'Slate could not save a restore point before this edit.'}</code>
        </div>
      )}
      {!a.checkpointFailed && (a.resolvedTarget || a.argv?.length) && (
        <div className={s.approvalContext}>
          {a.resolvedTarget && <code className={s.target} data-testid="approval-target" data-copy={a.resolvedTarget} data-copy-label="target" title={a.resolvedTarget}>{revealHiddenChars(a.resolvedTarget)}</code>}
          {a.argv?.length ? <code className={s.argv} data-testid="approval-argv" data-copy={targetRaw ?? ''} data-copy-label="command" title={targetRaw ?? ''}>{target}</code> : null}
        </div>
      )}
      {(editPreview || writePreview) && (
        <div className={s.previewWrap}>
          {a.replacesExisting && <span className={s.replacesNote}>Replaces an existing file</span>}
          <pre className={s.preview} tabIndex={0} aria-label="Proposed change">
            {editPreview ? (
              <>
                {oldText !== null && oldText.split('\n').map((line, i) => <span key={`o${i}`} className={s.previewRemoved}>- {revealHiddenChars(line) || ' '}</span>)}
                {newText !== null && newText.split('\n').map((line, i) => <span key={`n${i}`} className={s.previewAdded}>+ {revealHiddenChars(line) || ' '}</span>)}
              </>
            ) : revealHiddenChars(writeContent ?? '')}
          </pre>
        </div>
      )}
      <div className={s.approvalActions}>
        {canAlways && (
          <Button size="sm" variant="ghost" className={s.secondaryBtn} onClick={() => decide('allowAlways')} title="Always allow this exact action and target">Always</Button>
        )}
        {sessionAllowed && (
          <Button size="sm" variant="ghost" className={s.secondaryBtn} onClick={() => decide('allowSession')} title={a.category === 'system' ? 'Allow this exact action and target for this session' : 'Allow this tool for the rest of this session'}>Allow for this session {focused && <Kbd combo="A" />}</Button>
        )}
        <Button size="sm" variant="ghost" className={s.secondaryBtn} onClick={() => decide('deny')}>{a.checkpointFailed ? 'Stop run' : 'Deny'} {focused && <Kbd combo="Escape" />}</Button>
        <Button size="sm" variant="primary" className={s.approveBtn} onClick={() => decide('allowOnce')}>{a.checkpointFailed ? 'Continue without restore point' : 'Approve'} {focused && <Kbd combo="Enter" />}</Button>
      </div>
    </m.div>
  );
}
