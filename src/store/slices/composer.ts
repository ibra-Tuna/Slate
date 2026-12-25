import type { ComposerState, PendingAttachment, QueuedMessage } from '../../shared/uiTypes';
import type { AppState, SliceCreator } from '../types';

/** Per-tab composer (§5.13): draft, attachments and the queued follow-up (CHAT-8). */
export interface ComposerSlice {
  composers: Record<string, ComposerState>;
  setDraft: (tabId: string, draft: string) => void;
  addAttachments: (tabId: string, items: PendingAttachment[]) => void;
  updateAttachment: (tabId: string, localId: string, patch: Partial<PendingAttachment>) => void;
  removeAttachment: (tabId: string, localId: string) => void;
  addMention: (tabId: string, path: string) => void;
  clearComposer: (tabId: string) => void;
  setQueued: (tabId: string, queued: QueuedMessage | null) => void;
  /** Restores saved drafts by tab id without marking them dirty. */
  hydrateDrafts: (drafts: Record<string, string>) => void;
}

export const EMPTY_COMPOSER: ComposerState = Object.freeze({ draft: '', attachments: [], trigger: null, queued: null }) as ComposerState;

export const composerOf = (st: AppState, tabId: string | null | undefined): ComposerState =>
  (tabId && st.composers[tabId]) || EMPTY_COMPOSER;

const requiresMentionFilter = (draft: string) => draft.includes('@');

export const createComposerSlice: SliceCreator<ComposerSlice> = (set, get) => {
  const patch = (tabId: string, fn: (c: ComposerState) => ComposerState) =>
    set(s => ({ composers: { ...s.composers, [tabId]: fn(s.composers[tabId] ?? EMPTY_COMPOSER) } }));
  return {
    composers: {},
    setDraft: (tabId, draft) => {
      const prev = composerOf(get(), tabId);
      if (prev.draft === draft) return;
      // Drop picked @ paths once their token disappears from the draft (FEAT-1).
      const mentions = requiresMentionFilter(draft) ? (prev.mentions ?? []).filter(m => draft.includes(`@${m}`)) : prev.mentions;
      patch(tabId, c => ({ ...c, draft, mentions }));
    },
    addAttachments: (tabId, items) => patch(tabId, c => ({ ...c, attachments: [...c.attachments, ...items] })),
    updateAttachment: (tabId, localId, p) => patch(tabId, c => ({ ...c, attachments: c.attachments.map(a => (a.localId === localId ? { ...a, ...p } : a)) })),
    removeAttachment: (tabId, localId) => patch(tabId, c => ({ ...c, attachments: c.attachments.filter(a => a.localId !== localId) })),
    addMention: (tabId, path) => patch(tabId, c => ({ ...c, mentions: [...new Set([...(c.mentions ?? []), path])] })),
    clearComposer: tabId => patch(tabId, c => ({ ...c, draft: '', attachments: [], trigger: null, mentions: [] })),
    setQueued: (tabId, queued) => patch(tabId, c => ({ ...c, queued })),
    hydrateDrafts: drafts => set(s => {
      const entries = Object.entries(drafts).filter(([, draft]) => typeof draft === 'string' && draft.length > 0);
      if (entries.length === 0) return {};
      const composers = { ...s.composers };
      for (const [tabId, draft] of entries) composers[tabId] = { ...(composers[tabId] ?? EMPTY_COMPOSER), draft };
      return { composers };
    }),
  };
};
