import type { ComposerState, PendingAttachment, QueuedMessage } from '../../shared/uiTypes';
import type { AppState, SliceCreator } from '../types';

/** Per-tab composer (§5.13): draft, attachments and the queued follow-up (CHAT-8). */
export interface ComposerSlice {
  composers: Record<string, ComposerState>;
  setDraft: (tabId: string, draft: string) => void;
  addAttachments: (tabId: string, items: PendingAttachment[]) => void;
  updateAttachment: (tabId: string, localId: string, patch: Partial<PendingAttachment>) => void;
  removeAttachment: (tabId: string, localId: string) => void;
  clearComposer: (tabId: string) => void;
  setQueued: (tabId: string, queued: QueuedMessage | null) => void;
}

export const EMPTY_COMPOSER: ComposerState = Object.freeze({ draft: '', attachments: [], trigger: null, queued: null }) as ComposerState;

export const composerOf = (st: AppState, tabId: string | null | undefined): ComposerState =>
  (tabId && st.composers[tabId]) || EMPTY_COMPOSER;

export const createComposerSlice: SliceCreator<ComposerSlice> = (set, get) => {
  const patch = (tabId: string, fn: (c: ComposerState) => ComposerState) =>
    set(s => ({ composers: { ...s.composers, [tabId]: fn(s.composers[tabId] ?? EMPTY_COMPOSER) } }));
  return {
    composers: {},
    setDraft: (tabId, draft) => { if (composerOf(get(), tabId).draft !== draft) patch(tabId, c => ({ ...c, draft })); },
    addAttachments: (tabId, items) => patch(tabId, c => ({ ...c, attachments: [...c.attachments, ...items] })),
    updateAttachment: (tabId, localId, p) => patch(tabId, c => ({ ...c, attachments: c.attachments.map(a => (a.localId === localId ? { ...a, ...p } : a)) })),
    removeAttachment: (tabId, localId) => patch(tabId, c => ({ ...c, attachments: c.attachments.filter(a => a.localId !== localId) })),
    clearComposer: tabId => patch(tabId, c => ({ ...c, draft: '', attachments: [], trigger: null })),
    setQueued: (tabId, queued) => patch(tabId, c => ({ ...c, queued })),
  };
};
