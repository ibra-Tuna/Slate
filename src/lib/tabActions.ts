import { chatControllerFor } from '../chat/chatController';
import { commands } from '../shared/bindings';
import type { ProjectTabState } from '../shared/bindings';
import type { AppStore } from '../store/createAppStore';
import { composerOf } from '../store/slices/composer';
import { isBusy, streamOf } from '../store/slices/stream';
import { getStatus } from '../components/terminal/sessions';

interface ClosedTabSnapshot {
  tab: ProjectTabState;
  draft: string;
  attachments: ReturnType<typeof composerOf>['attachments'];
  queued: ReturnType<typeof composerOf>['queued'];
  mentions: string[];
}

async function restoreClosedTab(store: AppStore, snap: ClosedTabSnapshot): Promise<void> {
  try {
    const opened = await commands.openWorkspaceTab(snap.tab.workspaceRoot);
    const st = store.getState();
    const restored: ProjectTabState = {
      ...opened,
      activeConversationId: snap.tab.activeConversationId ?? opened.activeConversationId,
      openFilePath: snap.tab.openFilePath ?? opened.openFilePath,
      rightDrawerTab: snap.tab.rightDrawerTab ?? opened.rightDrawerTab,
      bottomTerminalOpen: snap.tab.bottomTerminalOpen ?? opened.bottomTerminalOpen,
    };
    if (st.tabs.some(t => t.id === opened.id)) {
      st.setActiveTab(opened.id);
      const fresh = store.getState();
      if (restored.activeConversationId && !fresh.tabs.find(t => t.id === opened.id)?.activeConversationId) {
        fresh.openConversation(opened.id, restored.activeConversationId);
      }
    } else {
      store.getState().addTab(restored);
    }
    const now = store.getState();
    if (snap.draft) now.setDraft(opened.id, snap.draft);
    if (snap.attachments.length) now.addAttachments(opened.id, snap.attachments);
    if (snap.queued) now.setQueued(opened.id, snap.queued);
    for (const m of snap.mentions) now.addMention(opened.id, m);
  } catch (e) {
    const message = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Could not reopen that tab';
    store.getState().pushToast({ message, tone: 'danger' });
  }
}

/**
 * Closes a project tab safely (CODE-18, CODE-60): asks before stopping a running agent/terminal,
 * and offers Undo when unsent text or attachments would be lost. Used by x, middle click,
 * Delete, the context menu and Ctrl+W.
 */
export async function requestCloseTab(store: AppStore, id: string): Promise<boolean> {
  const st = store.getState();
  const tab = st.tabs.find(t => t.id === id);
  if (!tab || st.tabs.length <= 1) return false;
  const comp = composerOf(st, id);
  const busy = isBusy(streamOf(st, id));
  const term = getStatus(id).state;
  const terminalBusy = term === 'running' || term === 'starting';
  if (busy || terminalBusy) {
    const ok = await st.requestConfirm({
      title: 'Stop the agent and close?',
      body: busy ? 'The reply in progress will be stopped.' : 'The running command in this tab will be stopped.',
      confirmLabel: 'Stop and close',
      danger: true,
    });
    if (!ok) return false;
  }
  const snapshot: ClosedTabSnapshot = {
    tab: { ...tab },
    draft: comp.draft,
    attachments: [...comp.attachments],
    queued: comp.queued,
    mentions: [...(comp.mentions ?? [])],
  };
  const losesText = snapshot.draft.trim().length > 0 || snapshot.attachments.length > 0 || !!snapshot.queued;
  if (busy) chatControllerFor(store).stop(id);
  store.getState().closeTab(id);
  if (losesText) {
    store.getState().pushToast({
      message: 'Tab closed',
      tone: 'neutral',
      ms: 8000,
      action: { label: 'Undo', run: () => { void restoreClosedTab(store, snapshot); } },
    });
  }
  return true;
}
