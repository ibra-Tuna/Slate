import type { PendingApproval } from '../shared/uiTypes';
import type { AppStore } from '../store/createAppStore';
import { useVoiceStore } from '../voice/voiceStore';
import { useMainView } from '../components/settings/viewStore';

export const approvalKeyOf = (a: Pick<PendingApproval, 'runId' | 'callId'>) => `${a.runId}:${a.callId}`;

/**
 * Brings the oldest waiting approval into view before focusing it (UI-1, UI-19, CODE-55, UI-4):
 * closes an overlay side panel, returns to its thread/tab, minimizes voice mode, then focuses.
 */
export async function focusOldestApproval(store: AppStore, approval: PendingApproval | undefined, tries = 6): Promise<void> {
  if (!approval) return;
  const st = store.getState();
  if (st.overlayPanel) st.closeOverlayPanel();
  // Approval cards only exist on the chat stage; leave Settings/Models when Review is clicked.
  if (useMainView.getState().view !== 'chat') useMainView.getState().setView('chat');
  const voice = useVoiceStore.getState();
  if (voice.open && !voice.minimized) useVoiceStore.setState({ minimized: true });
  if (st.activeTabId !== approval.tabId) {
    st.setActiveTab(approval.tabId);
  }
  const tab = store.getState().tabs.find(t => t.id === approval.tabId);
  if (tab && tab.activeConversationId !== approval.conversationId) {
    await store.getState().openConversation(approval.tabId, approval.conversationId);
  }
  const key = approvalKeyOf(approval);
  if (typeof document === 'undefined') return;
  let left = tries;
  const tryFocus = () => {
    if (typeof document === 'undefined') return false;
    const el = document.querySelector<HTMLElement>(`[data-approval="${CSS.escape(key)}"]`);
    if (el) {
      el.scrollIntoView({ block: 'center' });
      el.focus();
      return true;
    }
    return false;
  };
  // Focus immediately when the card is already on screen (also keeps keyboard flows snappy);
  // otherwise retry for a few frames after a panel closes / thread opens. Stop if the document
  // is torn down while retrying so no callback outlives the page.
  if (tryFocus()) return;
  if (typeof requestAnimationFrame !== 'function') return;
  const next = () => {
    if (typeof document === 'undefined') return;
    if (tryFocus() || --left <= 0) return;
    requestAnimationFrame(next);
  };
  requestAnimationFrame(next);
}
