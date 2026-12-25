import { useState } from 'react';
import { Suspense } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { lazyPreload } from '../../lib/lazyPreload';
import { revealHiddenChars } from '../../lib/visibleText';
import { Foldout } from '../../primitives/Foldout';
import type { ApprovalDecision, MessageBlock, ToolCallStatus } from '../../shared/bindings';
import { useAppStore } from '../../store/StoreProvider';
import s from './Tools.module.css';

const ToolApprovalCardLazy = lazyPreload(() => import('./ToolApprovalCard').then(m => ({ default: m.ToolApprovalCard })));
export const preloadToolApprovalCard = ToolApprovalCardLazy.preload;

type CallBlock = Extract<MessageBlock, { type: 'toolCall' }>;
type ResultBlock = Extract<MessageBlock, { type: 'toolResult' }>;

const STATUS_LABEL: Record<ToolCallStatus, string> = { pendingApproval: 'Needs approval', running: 'Running', completed: 'Done', denied: 'Rejected', error: 'Failed', stopped: 'Stopped', notRun: 'Not run' };

const argvSummary = (argv: unknown[]): string => argv
  .filter((v): v is string => typeof v === 'string')
  .map(t => (/^[\w@%+=:,./\\-]+$/.test(t) ? t : JSON.stringify(t)))
  .join(' ');

/** The one argument worth showing in the header: command line, target path or pattern (UI-20). */
export function callSummary(b: CallBlock): string {
  try {
    const a = JSON.parse(b.argumentsJson) as Record<string, unknown>;
    if (b.name === 'run_terminal_command' || b.name === 'run_shell') {
      if (Array.isArray(a.argv)) {
        const text = argvSummary(a.argv);
        if (text) return revealHiddenChars(text);
      }
      if (typeof a.command === 'string' && a.command.trim()) return revealHiddenChars(a.command);
    }
    const v = a.path ?? a.pattern ?? a.command ?? Object.values(a)[0];
    if (typeof v === 'string') return revealHiddenChars(v);
  } catch { /* fall through to resolved target */ }
  return revealHiddenChars(b.resolvedTarget ?? '');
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
            <code title={callSummary(call)}>{callSummary(call)}</code>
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
