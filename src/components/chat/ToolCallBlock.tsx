import { useState } from 'react';
import { Icon, type IconName } from '../../design/icons/Icon';
import type { MessageBlock, ToolCallStatus } from '../../shared/bindings';
import { useAppStore } from '../../store/StoreProvider';
import { ToolApprovalCard } from './ToolApprovalCard';
import s from './Tools.module.css';

type CallBlock = Extract<MessageBlock, { type: 'toolCall' }>;
type ResultBlock = Extract<MessageBlock, { type: 'toolResult' }>;

const STATUS_LABEL: Record<ToolCallStatus, string> = { pendingApproval: 'Needs approval', running: 'Running', completed: 'Done', denied: 'Denied', error: 'Failed' };
const ICON: Record<CallBlock['category'], IconName> = { read: 'eye', edit: 'pencil', shell: 'terminal', mcp: 'plug' };

/** The one argument worth showing in the header: path, pattern or command. */
export function callSummary(b: CallBlock): string {
  if (b.resolvedTarget) return b.resolvedTarget;
  try {
    const a = JSON.parse(b.argumentsJson) as Record<string, unknown>;
    const v = a.path ?? a.pattern ?? a.command ?? Object.values(a)[0];
    return typeof v === 'string' ? v : '';
  } catch { return ''; }
}

/** A tool call in the transcript: status chip, target, and the result behind a collapse. */
export function ToolCallBlock({ call, result }: { call: CallBlock; result?: ResultBlock }) {
  const approval = useAppStore(st => st.approvals.find(a => a.callId === call.callId));
  const [open, setOpen] = useState<boolean | null>(null);
  const failed = call.status === 'error' || result?.isError;
  const expanded = open ?? !!failed;
  const hasResult = !!result && result.output.length > 0;
  return (
    <div className={s.tool} data-status={call.status} data-testid="tool-call">
      <button type="button" className={s.toolHead} aria-expanded={hasResult ? expanded : undefined} disabled={!hasResult}
        onClick={() => setOpen(!expanded)} aria-label={`${call.name} ${callSummary(call)}, ${STATUS_LABEL[call.status]}`}>
        <Icon name={ICON[call.category]} size={14} />
        <code className={s.toolName}>{call.name}</code>
        <span className={s.toolTarget}>{callSummary(call)}</span>
        <span className={s.status} data-status={call.status}>{STATUS_LABEL[call.status]}</span>
        {hasResult && <Icon name="chevron-right" size={12} className={s.chev} />}
      </button>
      {approval && <ToolApprovalCard approval={approval} />}
      {hasResult && expanded && (
        <pre className={s.result} data-error={failed ? '' : undefined}>{result.output}{result.truncated ? '\n… truncated' : ''}</pre>
      )}
    </div>
  );
}
