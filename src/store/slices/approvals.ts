import type { PendingApproval } from '../../shared/uiTypes';
import type { FileChangeRecord } from '../../shared/bindings';
import type { AppState, SliceCreator } from '../types';

/** View model of pending tool approvals and the session's file changes. Rust holds the authority (Task 3.1). */
export interface ApprovalsSlice {
  approvals: PendingApproval[];
  /** Open file changes by tab (from `fileChanged` events and `list_changes`). */
  changes: Record<string, FileChangeRecord[]>;
  /** Unified or split diff in the Changes pane; kept for the app session. */
  diffMode: 'unified' | 'split';
  setDiffMode: (m: 'unified' | 'split') => void;
  addApproval: (a: PendingApproval) => void;
  removeApproval: (runId: string, callId: string) => void;
  clearApprovals: (runId: string) => void;
  setChanges: (tabId: string, list: FileChangeRecord[]) => void;
  upsertChange: (rec: FileChangeRecord) => void;
}

const EMPTY_CHANGES: FileChangeRecord[] = [];
export const changesOf = (st: AppState, tabId: string | null): FileChangeRecord[] =>
  (tabId && st.changes[tabId]) || EMPTY_CHANGES;

export const createApprovalsSlice: SliceCreator<ApprovalsSlice> = set => ({
  approvals: [],
  changes: {},
  diffMode: 'unified',
  setDiffMode: diffMode => set({ diffMode }),
  addApproval: a => set(s => (s.approvals.some(x => x.runId === a.runId && x.callId === a.callId) ? {} : { approvals: [...s.approvals, a] })),
  removeApproval: (runId, callId) => set(s => ({ approvals: s.approvals.filter(a => !(a.runId === runId && a.callId === callId)) })),
  clearApprovals: runId => set(s => (s.approvals.some(a => a.runId === runId) ? { approvals: s.approvals.filter(a => a.runId !== runId) } : {})),
  setChanges: (tabId, list) => set(s => ({ changes: { ...s.changes, [tabId]: list } })),
  upsertChange: rec => set(s => {
    const cur = s.changes[rec.tabId] ?? [];
    const i = cur.findIndex(c => c.id === rec.id);
    const next = i >= 0 ? cur.map((c, j) => (j === i ? rec : c)) : [...cur, rec];
    return { changes: { ...s.changes, [rec.tabId]: next } };
  }),
});
