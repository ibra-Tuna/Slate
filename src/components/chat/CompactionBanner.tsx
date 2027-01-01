import { useState } from 'react';
import { cancelCompaction, clearCompaction, compactConversation } from '../../chat/compaction';
import { Icon } from '../../design/icons/Icon';
import { Button } from '../../primitives/Button';
import { activeConversationId } from '../../store/slices/chat';
import { isBusy, streamOf } from '../../store/slices/stream';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import s from './Message.module.css';

/**
 * Compact status strip above the transcript: shows an in-flight compaction with Cancel, or the
 * persisted summary of compacted earlier messages with a disclosure to inspect it, Recompact and
 * Remove summary. Full message history always stays in the thread.
 */
export function CompactionBanner() {
  const store = useAppStoreApi();
  const tabId = useAppStore(st => st.activeTabId);
  const conversationId = useAppStore(st => activeConversationId(st, st.activeTabId));
  const compaction = useAppStore(st => (conversationId ? st.compactions[conversationId] ?? null : null));
  const run = useAppStore(st => (tabId ? st.compactionRuns[tabId] ?? null : null));
  const busy = useAppStore(st => isBusy(streamOf(st, st.activeTabId)));
  const [open, setOpen] = useState(false);
  if (!conversationId) return null;
  const activeRun = run && run.conversationId === conversationId ? run : null;
  if (!compaction && !activeRun) return null;
  const removeSummary = async () => {
    const ok = await store.getState().requestConfirm({
      title: 'Remove the compaction summary?',
      body: 'The full conversation history stays in this thread. Future requests will include all messages again until the context is compacted next time.',
      confirmLabel: 'Remove summary',
    });
    if (ok) {
      clearCompaction(store, conversationId);
      setOpen(false);
    }
  };
  return (
    <div className={s.compactionBanner} data-testid="compaction-banner">
      {activeRun && (
        <div className={s.compactionRow} role="status">
          <Icon name="archive" size={13} />
          <span className={s.compactionText}>
            {activeRun.status === 'running' ? 'Compacting earlier messages for the model…' : 'Compaction failed'}
          </span>
          <Button size="sm" variant="ghost" onClick={() => tabId && cancelCompaction(store, tabId)}>Cancel</Button>
        </div>
      )}
      {!activeRun && compaction && (
        <div className={s.compactionRow}>
          <Icon name="archive" size={13} />
          <span className={s.compactionText}>
            Context compacted · {compaction.summarizedMessages} earlier {compaction.summarizedMessages === 1 ? 'message' : 'messages'} summarized for the model. Full history kept.
          </span>
          <Button
            size="sm" variant="ghost"
            aria-expanded={open} aria-controls="compaction-summary-panel"
            onClick={() => setOpen(v => !v)}
          >
            {open ? 'Hide summary' : 'View summary'}
          </Button>
          <Button
            size="sm" variant="ghost"
            disabled={busy}
            title={busy ? 'Stop the active reply before compacting again' : 'Summarize more older messages'}
            onClick={() => tabId && void compactConversation(store, tabId, { source: 'manual' })}
          >
            Recompact
          </Button>
        </div>
      )}
      {!activeRun && compaction && open && (
        <div id="compaction-summary-panel" className={s.compactionSummary} data-testid="compaction-summary">
          <p className={s.compactionSummaryText}>{compaction.summary}</p>
          <div className={s.compactionMeta}>
            <span>
              {compaction.source === 'auto' ? 'Automatic' : 'Manual'}
              {compaction.model ? ` · ${compaction.model}` : ''}
              {compaction.createdAt ? ` · ${new Date(compaction.createdAt).toLocaleString()}` : ''}
            </span>
            <Button size="sm" variant="ghost" icon="trash" onClick={() => void removeSummary()}>Remove summary</Button>
          </div>
        </div>
      )}
    </div>
  );
}
