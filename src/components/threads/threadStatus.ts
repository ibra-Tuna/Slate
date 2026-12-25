import type { ConversationSummary } from '../../shared/bindings';
import type { AppState } from '../../store/types';
import { messagesOf } from '../../store/slices/chat';

export type ThreadStatusKind = 'running' | 'approval' | 'failed' | 'stopped' | 'done' | 'idle';
export interface ThreadStatus { kind: ThreadStatusKind; text: string }

/** Derives a thread's status line from the agent run state (stream, approvals, file changes, last message). */
export function threadStatusOf(st: AppState, c: ConversationSummary): ThreadStatus {
  const stream = st.streams[c.tabId];
  const approval = st.approvals.some(a => a.tabId === c.tabId && a.conversationId === c.id);
  if (approval) return { kind: 'approval', text: 'needs approval' };
  const live = stream && stream.conversationId === c.id && (stream.status === 'streaming' || stream.status === 'stopping');
  if (live) {
    const n = (st.changes[c.tabId] ?? []).length;
    return { kind: 'running', text: n > 0 ? `running · ${n} file${n === 1 ? '' : 's'}` : 'running' };
  }
  // A thread restored from an earlier session is not loaded yet: do not call it a draft (CODE-83).
  if (st.messages[c.id] === undefined) return { kind: 'idle', text: c.preview ? c.preview.slice(0, 60) : '' };
  const msgs = messagesOf(st, c.id);
  const last = [...msgs].reverse().find(m => m.role === 'assistant');
  if (last?.status === 'error') return { kind: 'failed', text: last.error?.message ? `failed · ${last.error.message}` : 'failed' };
  if (last?.status === 'stopped') return { kind: 'stopped', text: 'stopped' };
  if (!last) return { kind: 'idle', text: 'draft' };
  return { kind: 'done', text: `done · ${msgs.length} message${msgs.length === 1 ? '' : 's'}` };
}

/** "now", "2m", "14m", "1h", "3h", "2d", "5w". */
export function relativeTime(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d}d`;
  return `${Math.round(d / 7)}w`;
}
