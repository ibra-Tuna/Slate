import { respondApproval } from '../agent/agentClient';
import type { AppStore } from '../store/createAppStore';

/**
 * Toggles Plan mode for one tab. Enabling Plan denies any pending Build-mode approvals for
 * that tab first so a previously requested edit/shell action cannot execute read-only.
 */
export function setPlanModeForTab(store: AppStore, tabId: string, on: boolean): void {
  store.getState().setPlanMode(tabId, on);
  if (!on) return;
  const pending = store.getState().approvals.filter(a => a.tabId === tabId);
  for (const a of pending) {
    void respondApproval(store, a.runId, a.callId, 'deny');
  }
}
