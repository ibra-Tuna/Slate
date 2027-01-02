import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type KeyboardEvent } from 'react';
import { m } from 'motion/react';
import { lazyPreload } from '../../lib/lazyPreload';
import { chatControllerFor } from '../../chat/chatController';
import { setPlanModeForTab } from '../../chat/planMode';
import {
  attachFiles, attachPastedText, MAX_ATTACHMENT_BYTES, PASTE_CHIP_CHARS, removeChip, restorePastedText, formatBytes,
} from '../../chat/composerAttachments';
import { applyTrigger, parseTrigger, type Trigger } from '../../chat/parseTrigger';
import { filterMentions, listMentionCandidates } from '../../chat/sources';
import { filterSlashCommands } from '../../chat/slashCommands';
import type { MentionCandidate } from '../../shared/uiTypes';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { Button } from '../../primitives/Button';
import { focusOldestApproval } from '../../lib/approvalFocus';
import { activeConversationId, messagesOf } from '../../store/slices/chat';
import { composerOf } from '../../store/slices/composer';
import { isBusy, streamOf } from '../../store/slices/stream';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { expandVoice, finishDictation, moveVoiceHere, resumeVoice, toggleDictation, toggleVoiceStage } from '../../voice/voiceActions';
import { useVoiceStore, voiceOwnsContext } from '../../voice/voiceStore';
import { AttachmentChips } from './composer/AttachmentChips';
import { AttachmentPreviewLazy } from './composer/attachmentPreviewLazy';
import { previewFromPending } from './composer/attachmentPreviewData';
import { DropOverlay } from './composer/DropOverlay';
import { QueuedChip } from './composer/QueuedChip';
import { TriggerMenu, type MenuItem } from './composer/TriggerMenu';
import { ModelPicker } from './ModelPicker';
import { RuntimeChip } from '../telemetry/RuntimeChip';
import s from './Composer.module.css';
import cs from './composer/composer.module.css';

const MENU_ID = 'composer-menu';
const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
const VoicePanelLazy = lazyPreload(() => import('../voice/VoicePanel').then(m => ({ default: m.VoicePanel })));
const VoicePanel = VoicePanelLazy.Component;
export const preloadVoicePanel = VoicePanelLazy.preload;

/** Composer: Enter sends, Shift+Enter inserts a newline, Stop replaces Send while a reply streams. */
export function PromptCapsule() {
  const store = useAppStoreApi();
  const tabId = useAppStore(st => st.activeTabId);
  const activeConvId = useAppStore(st => activeConversationId(st, st.activeTabId));
  const draft = useAppStore(st => composerOf(st, st.activeTabId).draft);
  const attachments = useAppStore(st => composerOf(st, st.activeTabId).attachments);
  const queued = useAppStore(st => composerOf(st, st.activeTabId).queued);
  const planMode = useAppStore(st => !!(st.activeTabId && st.planModeTabs[st.activeTabId]));
  const busy = useAppStore(st => isBusy(streamOf(st, st.activeTabId)));
  const sendKey = useAppStore(st => st.settings.ui.sendKey);
  const voiceOpen = useVoiceStore(st => st.open);
  const voiceMinimized = useVoiceStore(st => st.minimized);
  const voiceTyping = useVoiceStore(st => st.open && st.typing && !st.minimized);
  const voiceOwnerTab = useVoiceStore(st => st.ownerTabId);
  const voiceOwnerConversation = useVoiceStore(st => st.ownerConversationId);
  const voiceOwnerHere = voiceOwnsContext(
    { ownerTabId: voiceOwnerTab, ownerConversationId: voiceOwnerConversation, dictating: false },
    tabId, activeConvId,
  );
  const showVoicePanel = voiceOpen && !voiceMinimized && !voiceTyping && voiceOwnerHere;
  const dictatingAny = useVoiceStore(st => st.dictating);
  const dictatingOwner = useVoiceStore(st => st.dictating && st.ownerTabId === tabId);
  const dictatingPartial = useVoiceStore(st => st.partial);
  const voiceError = useVoiceStore(st => st.error);
  const showVoiceError = !voiceOpen && !!voiceError;
  const ownerTitle = useAppStore(st => {
    const conv = voiceOwnerConversation ? st.convMeta[voiceOwnerConversation] ?? st.conversations.find(c => c.id === voiceOwnerConversation) : undefined;
    const tab = voiceOwnerTab ? st.tabs.find(t => t.id === voiceOwnerTab) : undefined;
    return conv?.title || tab?.title || 'another chat';
  });
  const voiceElsewhere = voiceOpen && !voiceMinimized && !voiceTyping && !voiceOwnerHere && !dictatingAny;
  const dictationElsewhere = dictatingAny && !dictatingOwner;
  const dictationSendingRef = useRef(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [capsule, setCapsule] = useState<HTMLDivElement | null>(null);
  const ctl = chatControllerFor(store);

  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const [files, setFiles] = useState<MentionCandidate[] | null>(null);
  const [dragging, setDragging] = useState(false);
  const [note, setNote] = useState('');
  const [previewId, setPreviewId] = useState<string | null>(null);
  const tabIdRef = useRef(tabId);
  tabIdRef.current = tabId;
  const requestSeq = useRef(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [draft, showVoicePanel]);

  // Returning from voice to the text composer puts focus in the message box.
  useEffect(() => {
    if (voiceTyping) ref.current?.focus();
  }, [voiceTyping]);

  // Closing/minimizing the voice panel puts focus back in the composer (never <body>).
  const wasPanelOpen = useRef(false);
  useEffect(() => {
    const was = wasPanelOpen.current;
    wasPanelOpen.current = showVoicePanel;
    if (was && !showVoicePanel && !voiceTyping) ref.current?.focus();
  }, [showVoicePanel, voiceTyping]);

  // Menus are cached per project tab; clearing the cache also drops any stale in-flight reply.
  useEffect(() => {
    requestSeq.current += 1;
    setFiles(null);
    setTrigger(null);
    setDismissed(null);
    setActive(0);
  }, [tabId]);

  // Lazy-load menu sources the first time their trigger opens.
  useEffect(() => {
    if (!trigger) {
      // Clear the cached list on close so newly created files are found next time (CODE-52).
      setFiles(null);
      return;
    }
    if (!tabId) return;
    const seq = requestSeq.current;
    if (trigger.kind === '@' && files === null) {
      void listMentionCandidates(tabId).then(list => {
        if (seq === requestSeq.current && tabIdRef.current === tabId) setFiles(list);
      });
    }
  }, [trigger, tabId, files]);

  // Drag-drop over the window shows the overlay; drop attaches.
  useEffect(() => {
    if (!tabId) return;
    let depth = 0;
    setDragging(false);
    const reset = () => { depth = 0; setDragging(false); };
    const enter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setDragging(true); } };
    const leave = () => { if (depth > 0 && --depth === 0) setDragging(false); };
    const over = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      const filesDrag = hasFiles(e);
      reset();
      if (!filesDrag) return;
      e.preventDefault();
      const list = Array.from(e.dataTransfer?.files ?? []);
      if (list.length) void attachFiles(store, tabId, list);
    };
    const dragend = () => reset();
    window.addEventListener('dragenter', enter); window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over); window.addEventListener('drop', drop);
    window.addEventListener('dragend', dragend);
    return () => {
      window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over); window.removeEventListener('drop', drop);
      window.removeEventListener('dragend', dragend);
    };
  }, [store, tabId]);

  const items: MenuItem[] = useMemo(() => {
    if (!trigger) return [];
    if (trigger.kind === '@') {
      return filterMentions(files ?? [], trigger.query).map(c => ({ id: c.path, label: c.name, detail: c.path, icon: 'file' as const }));
    }
    return filterSlashCommands(trigger.query).map(c => ({ id: c.name, label: `/${c.name}`, detail: c.detail, icon: 'slash' as const }));
  }, [trigger, files]);

  const open = trigger !== null && dismissed !== trigger.start;
  const syncTrigger = useCallback((text: string, caret: number) => {
    const t = parseTrigger(text, caret);
    setTrigger(t);
    setActive(0);
    if (!t) setDismissed(null);
  }, []);

  if (!tabId) return null;
  const previewChip = previewId ? attachments.find(a => a.localId === previewId) ?? null : null;
  const allReady = attachments.every(a => a.status === 'ready');
  const canSend = (draft.trim().length > 0 || attachments.length > 0) && allReady;
  const submit = () => {
    // Sending while dictating flushes the unfinished phrase into the draft first so no spoken
    // words are lost, then sends whatever the draft contains.
    if (dictatingOwner) {
      if (dictationSendingRef.current) return;
      dictationSendingRef.current = true;
      void finishDictation().then(() => {
        const cur = composerOf(store.getState(), tabId);
        const ready = cur.attachments.every(a => a.status === 'ready');
        if ((cur.draft.trim().length > 0 || cur.attachments.length > 0) && ready) {
          const r = ctl.send(tabId);
          setNote(r === 'blocked' ? 'The selected model cannot read images. Pick a vision model or remove the images.' : '');
        }
      }).catch(() => {
        setNote('Could not finish dictation. Your draft was kept.');
      }).finally(() => {
        dictationSendingRef.current = false;
      });
      return;
    }
    if (!canSend) return;
    const r = ctl.send(tabId);
    setNote(r === 'blocked' ? 'The selected model cannot read images. Pick a vision model or remove the images.' : '');
    if (voiceError) useVoiceStore.setState({ error: null });
  };
  const pick = (index: number) => {
    const el = ref.current; const it = items[index];
    if (!el || !trigger || !it) return;
    const caret = el.selectionStart;
    const r = applyTrigger(draft, caret, trigger, trigger.kind === '@' ? `@${it.detail ?? it.label}` : it.label);
    store.getState().setDraft(tabId, r.text);
    if (trigger.kind === '@') store.getState().addMention(tabId, it.detail ?? it.label);
    setTrigger(null);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(r.caret, r.caret); });
  };

  const insertTrigger = (ch: '@' | '/') => {
    const el = ref.current;
    const caret = el?.selectionStart ?? draft.length;
    const before = draft.slice(0, caret);
    const lead = before.length > 0 && !/\s$/.test(before) ? ' ' : '';
    const next = before + lead + ch + draft.slice(caret);
    const pos = before.length + lead.length + 1;
    store.getState().setDraft(tabId, next);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(pos, pos); syncTrigger(next, pos); });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (items.length) { e.preventDefault(); setActive(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length); }
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && items.length) { e.preventDefault(); pick(active); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDismissed(trigger!.start); return; }
    }
    // PROM-11: ArrowUp in an empty composer edits the last message you sent (when not busy).
    if (e.key === 'ArrowUp' && !draft && !busy && !dictatingOwner) {
      const st = store.getState();
      const cid = activeConversationId(st, tabId);
      const lastMine = cid ? [...messagesOf(st, cid)].reverse().find(m => m.role === 'user') : undefined;
      if (lastMine) { e.preventDefault(); st.setEditing(lastMine.id); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      // Settings → Interface → Send key: plain Enter, or Ctrl/⌘+Enter.
      const mod = e.metaKey || e.ctrlKey;
      if (sendKey === 'ctrlEnter' ? mod : true) { e.preventDefault(); submit(); }
    }
    // UI-9: Escape stops dictation (flushing the last phrase into the draft) before anything else.
    else if (e.key === 'Escape' && dictatingOwner) {
      e.preventDefault();
      e.stopPropagation();
      toggleDictation(store);
    }
    else if (e.key === 'Escape' && busy) {
      // With an approval waiting and an empty message box, Esc moves to the oldest card;
      // it must not stop the whole run (UI-25).
      const approval = !draft.trim() ? store.getState().approvals.find(a => a.tabId === tabId) : undefined;
      if (approval) {
        e.preventDefault();
        void focusOldestApproval(store, approval);
        return;
      }
      e.preventDefault();
      ctl.stop(tabId);
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const fl = Array.from(e.clipboardData.files);
    if (fl.length) { e.preventDefault(); void attachFiles(store, tabId, fl); return; }
    const text = e.clipboardData.getData('text/plain');
    if (text.length > PASTE_CHIP_CHARS) { e.preventDefault(); attachPastedText(store, tabId, text); }
  };
  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    const fl = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (fl.length) void attachFiles(store, tabId, fl);
  };

  const voiceReturning = voiceOpen && (voiceMinimized || !voiceOwnerHere);
  const voiceBtnLabel = !voiceOpen
    ? 'Voice mode'
    : voiceMinimized
      ? 'Show voice panel'
      : voiceReturning
        ? 'Return to voice chat'
        : 'Close voice mode';
  return (
    <div className={s.wrap}>
      {voiceElsewhere && (
        <div className={s.voiceElsewhere} role="status" data-testid="voice-elsewhere">
          <span className={s.voiceElsewhereText}>Voice is active in <strong>{ownerTitle}</strong></span>
          <Button size="sm" variant="ghost" onClick={() => expandVoice(store)}>Return</Button>
          <Button size="sm" variant="secondary" onClick={() => moveVoiceHere(store)}>Move here</Button>
        </div>
      )}
      {dictationElsewhere && (
        <div className={s.voiceElsewhere} role="status" data-testid="dictation-elsewhere">
          <span className={s.voiceElsewhereText}>Dictation is listening in <strong>{ownerTitle}</strong></span>
          <Button size="sm" variant="ghost" onClick={() => toggleDictation(store)}>Move dictation here</Button>
        </div>
      )}
      {showVoicePanel ? (
        <Suspense fallback={null}><VoicePanel /></Suspense>
      ) : (
      <m.div layout="position" className={`${s.capsule} ${cs.capsuleRel}`} ref={setCapsule} data-has-value={canSend ? '' : undefined} data-dragging={dragging ? '' : undefined} data-testid="capsule">
        {dragging && <DropOverlay />}
        <AttachmentChips items={attachments} onRemove={c => { if (previewId === c.localId) setPreviewId(null); removeChip(store, tabId, c); }} onShowInField={c => restorePastedText(store, tabId, c)} onPreview={c => setPreviewId(c.localId)} />
        {queued && <QueuedChip queued={queued} onCancel={() => ctl.removeQueued(tabId)} onSendNow={() => ctl.sendQueuedNow(tabId)} />}
        <label htmlFor="composer-input" className="sr-only">Message Slate</label>
        <textarea
          id="composer-input" ref={ref} className={s.input} rows={1} value={draft}
          placeholder="Ask Slate... @ to add files" aria-keyshortcuts={sendKey === 'ctrlEnter' ? 'Control+Enter' : 'Enter'}
          aria-controls={open ? MENU_ID : undefined} aria-autocomplete="list" aria-haspopup={open ? 'listbox' : undefined}
          aria-activedescendant={open && items.length ? `${MENU_ID}-${active}` : undefined}
          onChange={e => { store.getState().setDraft(tabId, e.target.value); setDismissed(null); syncTrigger(e.target.value, e.target.selectionStart); setNote(''); if (voiceError) useVoiceStore.setState({ error: null }); }}
          onSelect={e => syncTrigger(e.currentTarget.value, e.currentTarget.selectionStart)}
          onBlur={() => setTrigger(null)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        {dictatingOwner && (
          <p className={s.listenStatus} role="status" data-testid="dictation-status">
            <span className={s.listenLabel}>Listening…</span>
            {dictatingPartial && <span className={s.listenPartial}>{dictatingPartial}</span>}
          </p>
        )}
        {(note || showVoiceError || attachments.some(a => a.status === 'error')) && (
          <p className={cs.note} role="status">
            {note || (showVoiceError ? voiceError : null) || `Remove failed attachments to send. Files over ${formatBytes(MAX_ATTACHMENT_BYTES)} are not accepted.`}
          </p>
        )}
        <div className={s.bar}>
          <input ref={fileRef} type="file" multiple hidden data-testid="file-input" onChange={onPick} />
          <div className={s.barLeft}>
            <button type="button" className={s.chipBtn} onClick={() => insertTrigger('@')}><Icon name="at-sign" size={14} /><span>File</span></button>
            <button type="button" className={s.chipBtn} aria-label="Attach files" onClick={() => fileRef.current?.click()}><Icon name="paperclip" size={14} animate /><span>Attach</span></button>
            <button type="button" className={s.chipBtn} aria-keyshortcuts="Mod+K" title="Command palette (Ctrl K)" onClick={() => store.getState().setPaletteOpen(true)}><Icon name="command" size={14} animate /><span>Commands</span></button>
          </div>
          <div className={s.barRight}>
            <span className={s.modelGroup}>
              <button
                type="button"
                className={s.chipBtn}
                aria-label={`Mode: ${planMode ? 'Plan (read-only)' : 'Build'}`}
                aria-pressed={planMode}
                title={planMode ? 'Plan mode: read-only; edits and commands are blocked' : 'Build mode: supervised edits and commands'}
                onClick={() => setPlanModeForTab(store, tabId, !planMode)}
              >
                <Icon name={planMode ? 'lock' : 'code'} size={14} />
                <span>{planMode ? 'Plan' : 'Build'}</span>
              </button>
              <ModelPicker />
              <RuntimeChip compact />
            </span>
            <span className={s.barDivider} aria-hidden="true" />
            <span className={s.actionGroup}>
              <button
                type="button"
                className={s.voiceBtn}
                aria-label={!dictatingAny ? 'Dictate into message' : dictatingOwner ? 'Stop dictation' : 'Move dictation to this tab'}
                aria-pressed={dictatingAny}
                title={!dictatingAny
                  ? 'Dictate into the message'
                  : dictatingOwner
                    ? 'Stop dictation'
                    : 'Dictating in another tab — click to move dictation here'}
                onClick={() => toggleDictation(store)}
              >
                <Icon name="mic" size={16} />
              </button>
              {voiceTyping ? (
                <button
                  type="button"
                  className={s.useVoiceBtn}
                  aria-label="Use voice"
                  aria-keyshortcuts="Control+M Meta+M"
                  onClick={() => resumeVoice(store)}
                >
                  <AnimatedIcon name="voice-wave" size={16} />
                  <span>Use voice</span>
                </button>
              ) : (
                <button
                  type="button"
                  className={s.voiceBtn}
                  aria-label={voiceBtnLabel}
                  aria-pressed={voiceOpen && voiceOwnerHere}
                  aria-keyshortcuts="Control+M Meta+M"
                  title={voiceBtnLabel}
                  onClick={() => {
                    if (voiceReturning) expandVoice(store);
                    else toggleVoiceStage(store);
                  }}
                >
                  <AnimatedIcon name={voiceOpen ? 'voice-wave' : 'voice-orb'} size={16} paused={!voiceOpen} />
                </button>
              )}
              <m.button
                type="button"
                className={s.send}
                data-mode={busy ? 'stop' : 'send'}
                aria-label={busy ? 'Stop' : 'Send'}
                title={busy ? 'Stop' : 'Send'}
                disabled={!busy && !canSend}
                whileTap={busy || canSend ? { scale: 0.98 } : undefined}
                onClick={busy ? () => ctl.stop(tabId) : submit}
              >
                <span className={s.sendLabel}>{busy ? 'Stop' : 'Send'}</span>
                <AnimatedIcon name="send-stop" size={14} state={busy ? 'stop' : 'send'} />
              </m.button>
            </span>
          </div>
        </div>
        {open && (
          <TriggerMenu
            id={MENU_ID} anchor={capsule} items={items} activeIndex={active}
            label={trigger!.kind === '@' ? 'Files' : 'Slash commands'}
            empty={trigger!.kind === '@' ? (files === null ? 'Loading files...' : 'No matching files') : 'No matching commands'}
            onHover={setActive} onPick={pick}
          />
        )}
        {previewChip && (
          <AttachmentPreviewLazy.Component
            attachment={previewFromPending(previewChip)}
            onClose={() => setPreviewId(null)}
            onShowInField={previewChip.kind === 'pastedText' ? () => restorePastedText(store, tabId, previewChip) : undefined}
          />
        )}
      </m.div>
      )}
    </div>
  );
}
