import { useState } from 'react';
import { Suspense } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { lazyPreload } from '../../lib/lazyPreload';
import { Foldout } from '../../primitives/Foldout';
import type { ApprovalDecision, MessageBlock, ToolCallStatus } from '../../shared/bindings';
import { useAppStore } from '../../store/StoreProvider';
import s from './Tools.module.css';

const ToolApprovalCardLazy = lazyPreload(() => import('./ToolApprovalCard').then(m => ({ default: m.ToolApprovalCard })));
export const preloadToolApprovalCard = ToolApprovalCardLazy.preload;

type CallBlock = Extract<MessageBlock, { type: 'toolCall' }>;
type ResultBlock = Extract<MessageBlock, { type: 'toolResult' }>;

const STATUS_LABEL: Record<ToolCallStatus, string> = { pendingApproval: 'Needs approval', running: 'Running', completed: 'Done', denied: 'Rejected', error: 'Failed' };

/** The one argument worth showing in the header: path, pattern or command. */
export function callSummary(b: CallBlock): string {
  if (b.resolvedTarget) return b.resolvedTarget;
  try {
    const a = JSON.parse(b.argumentsJson) as Record<string, unknown>;
    const v = a.path ?? a.pattern ?? a.command ?? Object.values(a)[0];
    return typeof v === 'string' ? v : '';
  } catch { return ''; }
}

/** A tool call in the transcript: dot + name + target, result behind a collapse. Secondary to prose. */
export function ToolCallBlock({ call, result }: { call: CallBlock; result?: ResultBlock }) {
  const approval = useAppStore(st => st.approvals.find(a => a.callId === call.callId));
  const [open, setOpen] = useState<boolean | null>(null);
  const [decision, setDecision] = useState<ApprovalDecision | null>(null);
  const failed = call.status === 'error' || result?.isError;
  const expanded = open ?? !!failed;
  const hasResult = !!result && result.output.length > 0;
  return (
    <div className={s.tool} data-status={call.status} data-testid="tool-call">
      <button type="button" className={s.toolHead} aria-expanded={hasResult ? expanded : undefined} disabled={!hasResult}
        onClick={() => setOpen(!expanded)} aria-label={`${call.name} ${callSummary(call)}, ${STATUS_LABEL[call.status]}`}>
        <span className={s.statusDot} data-status={call.status} aria-hidden="true" />
        <code className={s.toolName}>{call.name}</code>
        <span className={s.toolTarget}>{callSummary(call)}</span>
        <span className={s.status} data-status={call.status}>{STATUS_LABEL[call.status]}</span>
        {hasResult && <AnimatedIcon name="chevron-toggle" size={12} className={s.chev} state={expanded ? 'expanded' : 'collapsed'} />}
      </button>
      <AnimatePresence initial={false}>
        {approval && (
          <Suspense fallback={<div className={s.decision} role="status">Loading approval…</div>}>
            <ToolApprovalCardLazy.Component key="approval" approval={approval} onDecide={setDecision} />
          </Suspense>
        )}
        {!approval && decision && (
          <m.div
            key="decision"
            className={s.decision}
            data-decision={decision}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98 }}
          >
            {decision === 'deny' ? <AnimatedIcon name="x-draw" size={12} play={1} /> : <AnimatedIcon name="approved" size={12} play={1} />}
            <span>{decision === 'deny' ? 'Rejected' : decision === 'allowAlways' ? 'Always allowed' : decision === 'allowSession' ? 'Allowed for session' : 'Approved'}</span>
            <code>{callSummary(call)}</code>
          </m.div>
        )}
      </AnimatePresence>
      {hasResult && (
        <Foldout open={expanded} className={s.toolFold} contentClassName={s.resultWrap} role="region" label={`${call.name} output`}>
          <pre className={s.result} data-error={failed ? '' : undefined}>{result.output}{result.truncated ? '\n… truncated' : ''}</pre>
        </Foldout>
      )}
    </div>
  );
}
