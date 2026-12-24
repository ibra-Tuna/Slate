import type { AppStore } from './createAppStore';
import type { AppState } from './types';

/**
 * Revokes image blob URLs once their chips leave the composer (send, queue, clear, tab close).
 * Revocation is deferred a microtask so synchronous move/restore sequences that temporarily
 * remove and re-add the same attachments do not invalidate a URL still in use.
 */
export function attachAttachmentUrlCleanup(store: AppStore): () => void {
  const urls = (s: AppState) => {
    const set = new Set<string>();
    for (const c of Object.values(s.composers ?? {})) {
      for (const a of c?.attachments ?? []) if (a.previewUrl) set.add(a.previewUrl);
      for (const a of c?.queued?.attachments ?? []) if (a.previewUrl) set.add(a.previewUrl);
    }
    return set;
  };
  let live = urls(store.getState());
  const pending = new Set<string>();
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    const current = urls(store.getState());
    for (const url of pending) {
      pending.delete(url);
      if (!current.has(url) && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
    }
  };
  return store.subscribe(state => state.composers, composers => {
    const next = urls({ ...store.getState(), composers });
    for (const url of live) if (!next.has(url)) pending.add(url);
    live = next;
    if (pending.size > 0 && !scheduled) { scheduled = true; queueMicrotask(flush); }
  });
}
