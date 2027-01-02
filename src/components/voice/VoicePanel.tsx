import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Icon } from '../../design/icons/Icon';
import { focusOldestApproval } from '../../lib/approvalFocus';
import { Button } from '../../primitives/Button';
import { IconButton } from '../../primitives/IconButton';
import { useLayer } from '../../primitives/LayerStackProvider';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { isBusy, streamOf } from '../../store/slices/stream';
import {
  beginPushToTalk, closeVoiceStage, endPushToTalk, interruptVoice,
  retryVoiceSession, setVoiceMuted,
} from '../../voice/voiceRuntime';
import { typeInstead } from '../../voice/voiceActions';
import {
  parseVoiceStyle, resolveVoiceVisualState, useVoiceStore,
} from '../../voice/voiceStore';
import { useMainView } from '../settings/viewStore';
import { VoiceVisualizer } from './VoiceVisualizer';
import s from './VoicePanel.module.css';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest('input, textarea')) return true;
  return target.isContentEditable || target.closest('[contenteditable="true"], [contenteditable=""]') !== null;
}

/**
 * In-flow composer voice panel: replaces the text composer while voice mode is active on its
 * owning chat. A compact visualizer is the primary presentation; transcripts live behind a
 * disclosure so the panel stays quiet, while status, approvals, errors and essential transport
 * controls remain immediately readable and keyboard accessible.
 */
export function VoicePanel() {
  const store = useAppStoreApi();
  const open = useVoiceStore(st => st.open);
  const status = useVoiceStore(st => st.status);
  const sessionId = useVoiceStore(st => st.sessionId);
  const backendState = useVoiceStore(st => st.backendState);
  const playbackActive = useVoiceStore(st => st.playbackActive);
  const muted = useVoiceStore(st => st.muted);
  const partial = useVoiceStore(st => st.partial);
  const lastTranscript = useVoiceStore(st => st.lastTranscript);
  const lastReply = useVoiceStore(st => st.lastReply);
  const notice = useVoiceStore(st => st.notice);
  const error = useVoiceStore(st => st.error);
  const ownerTabId = useVoiceStore(st => st.ownerTabId);
  const ownerConversationId = useVoiceStore(st => st.ownerConversationId);

  // Visual "thinking" reflects only the conversation voice owns, never another tab's run.
  const chatBusy = useAppStore(st => {
    if (!ownerTabId) return false;
    const stream = streamOf(st, ownerTabId);
    if (!isBusy(stream)) return false;
    return !ownerConversationId || stream.conversationId === ownerConversationId;
  });
  const ownerTitle = useAppStore(st => {
    const conv = ownerConversationId ? st.convMeta[ownerConversationId] ?? st.conversations.find(c => c.id === ownerConversationId) : undefined;
    const tab = ownerTabId ? st.tabs.find(t => t.id === ownerTabId) : undefined;
    return conv?.title || tab?.title || '';
  });
  const allApprovals = useAppStore(st => st.approvals);
  const approvals = useMemo(
    () => allApprovals.filter(a => a.tabId === ownerTabId && (!ownerConversationId || a.conversationId === ownerConversationId)),
    [allApprovals, ownerTabId, ownerConversationId],
  );
  const oldestApproval = useMemo(
    () => (approvals.length ? [...approvals].sort((a, b) => a.requestedAt - b.requestedAt)[0] : undefined),
    [approvals],
  );
  const style = useAppStore(st => parseVoiceStyle(st.settings.voice.style));
  const pushToTalk = useAppStore(st => st.settings.voice.pushToTalk);

  const pttRef = useRef(false);
  const [held, setHeld] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const visual = resolveVoiceVisualState({ open, status, backendState, muted, playbackActive, chatBusy });
  const live = status === 'live' && Boolean(sessionId);
  const canInterrupt = live && (visual === 'thinking' || visual === 'talking');
  const fatalError = status === 'error' || !sessionId;
  const hasTranscript = Boolean(partial || lastTranscript || lastReply);

  useLayer(true, { kind: 'voiceStage', onEscape: () => closeVoiceStage(store) });

  useEffect(() => {
    containerRef.current?.focus({ preventScroll: true });
  }, []);

  // Stage-scoped keys documented in the shortcuts sheet: M mute, Space interrupt, Esc end (layer
  // stack). They only apply while focus is inside the voice panel (or on the page body), so other
  // controls keep their keys; the text composer guard keeps typing from triggering them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      const active = document.activeElement;
      const focusInStage = active === document.body || (active instanceof Node && !!containerRef.current?.contains(active));
      if (!focusInStage) return;
      if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        void setVoiceMuted(store, !useVoiceStore.getState().muted);
      } else if (e.code === 'Space') {
        // UI-6: Space activates the focused control (button, switch, radio, slider); only an
        // empty selection interrupts.
        const target = e.target instanceof HTMLElement ? e.target : null;
        if (target?.closest('button, input, [role="switch"], [role="radio"]')) return;
        e.preventDefault();
        if (!e.repeat) void interruptVoice(store);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store]);

  // Releasing focus or hiding the window while holding push-to-talk must not leave the mic open.
  useEffect(() => {
    const release = () => {
      if (!pttRef.current) return;
      pttRef.current = false;
      setHeld(false);
      void endPushToTalk();
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') release(); };
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', onVisibility);
      release();
    };
  }, []);

  if (!open) return null;

  const statusWord = status === 'error'
    ? 'Offline'
    : status === 'starting'
      ? 'Connecting'
      : visual === 'listening'
        ? 'Listening'
        : visual === 'thinking'
          ? 'Thinking'
          : visual === 'talking'
            ? 'Speaking'
            : muted
              ? 'Paused'
              : 'Ready';

  const startPtt = () => {
    if (pttRef.current) return;
    pttRef.current = true;
    setHeld(true);
    void beginPushToTalk();
  };
  const stopPtt = () => {
    if (!pttRef.current) return;
    pttRef.current = false;
    setHeld(false);
    void endPushToTalk();
  };
  const pttPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    startPtt();
  };
  const pttKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault();
      startPtt();
    }
  };
  const pttKeyUp = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      stopPtt();
    }
  };

  const primaryAction = () => {
    if (canInterrupt) void interruptVoice(store);
    else if (muted || !live) void setVoiceMuted(store, false);
    else void setVoiceMuted(store, true);
  };
  const primaryLabel: string = canInterrupt && !pushToTalk ? 'Interrupt' : muted || !live ? 'Listen' : 'Mute';
  const primaryIcon = canInterrupt && !pushToTalk ? 'square' : muted || !live ? 'mic' : 'mic-off';

  const openSettings = () => {
    // Keep the session running; Settings/Models show the title-bar pill so the user can return.
    useMainView.getState().setView('settings', 'voice');
  };
  const liveCaption = !transcriptOpen && visual !== 'talking' ? partial : '';

  return (
    <div className={s.wrap}>
      <div
        ref={containerRef}
        className={s.panel}
        role="dialog"
        aria-label="Voice mode"
        tabIndex={-1}
        data-state={visual}
        data-status={status}
        data-testid="voice-panel"
      >
        <header className={s.top}>
          <div className={s.topLeft}>
            <span className={s.statusDot} data-live={live && visual !== 'idle' ? '' : undefined} aria-hidden="true" />
            <span className={s.heading} role="status" data-testid="voice-status">{statusWord}</span>
            {ownerTitle && <span className={s.owner} title={`Voice is bound to ${ownerTitle}`}>in {ownerTitle}</span>}
          </div>
          <div className={s.topRight}>
            <Button
              size="sm" variant="ghost" className={s.transcriptToggle}
              aria-expanded={transcriptOpen} aria-controls="voice-transcript-panel"
              onClick={() => setTranscriptOpen(v => !v)}
            >
              <Icon name="chevron-down" size={12} className={s.toggleChevron} data-open={transcriptOpen ? '' : undefined} />
              Transcript
            </Button>
            <Button size="sm" variant="ghost" onClick={() => typeInstead(store)}>Type instead</Button>
            <IconButton
              label="Open voice settings" icon="settings" size="sm"
              onClick={openSettings}
            />
            <IconButton
              label="Minimize voice mode" icon="minimize" size="sm"
              onClick={() => useVoiceStore.setState({ minimized: true })}
            />
          </div>
        </header>

        <div className={s.stage}>
          <VoiceVisualizer state={visual} style={style} />
          {liveCaption && <p className={s.liveCaption} data-testid="voice-partial">{liveCaption}</p>}
          {hasTranscript && (
            <div
              id="voice-transcript-panel"
              className={s.transcriptPanel}
              data-testid="voice-transcript"
              hidden={!transcriptOpen}
            >
              {lastTranscript && (
                <p className={s.transcriptRow}>
                  <span className={s.transcriptWho}>You</span>
                  <span className={s.transcriptText}>{lastTranscript}</span>
                </p>
              )}
              {(lastReply || (visual === 'talking' && lastReply)) && (
                <p className={s.transcriptRow}>
                  <span className={s.transcriptWho}>Slate</span>
                  <span className={s.transcriptText}>{lastReply}</span>
                </p>
              )}
              {partial && (
                <p className={s.transcriptRow}>
                  <span className={s.transcriptWho}>Hearing</span>
                  <span className={s.transcriptText}>{partial}</span>
                </p>
              )}
              {!lastTranscript && !lastReply && !partial && (
                <p className={s.transcriptEmpty}>Nothing said yet in this chat.</p>
              )}
            </div>
          )}

          {approvals.length > 0 && (
            <div className={s.approvalPanel} role="alert" data-testid="voice-approvals">
              <div className={s.approvalText}>
                <Icon name="shield" size={14} />
                <span>Slate needs your approval{approvals.length > 1 ? ` (${approvals.length})` : ''}</span>
              </div>
              <div className={s.panelActions}>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    // Leaving voice to review an approval must mute the live microphone; a noisy
                    // transcript could otherwise stop the run that is waiting for approval.
                    typeInstead(store);
                    // UI-4: minimize the panel first so the approval card is visible, then focus it.
                    void focusOldestApproval(store, oldestApproval);
                  }}
                >
                  Review
                </Button>
              </div>
            </div>
          )}

          {notice && (
            <div className={s.noticePanel} role="status" data-testid="voice-notice">
              <div className={s.noticeText}>
                <Icon name="alert" size={14} />
                <span>{notice}</span>
              </div>
              <div className={s.panelActions}>
                <Button size="sm" variant="ghost" onClick={openSettings}>Voice settings</Button>
              </div>
            </div>
          )}

          {error && (
            <div className={s.errorPanel} role="alert" data-testid="voice-error" data-fatal={fatalError ? '' : undefined}>
              <div className={s.errorText}>
                <Icon name="alert" size={14} />
                <span>{error}</span>
              </div>
              <div className={s.panelActions}>
                {fatalError
                  ? <Button size="sm" variant="secondary" icon="refresh" onClick={() => retryVoiceSession(store)}>Retry</Button>
                  : <Button size="sm" variant="ghost" icon="x" onClick={() => useVoiceStore.setState({ error: null })}>Dismiss</Button>}
              </div>
            </div>
          )}
        </div>

        <footer className={s.dock}>
          <div className={s.controls}>
            {pushToTalk ? (
              <Button
                variant="primary"
                icon="mic"
                className={s.primary}
                data-testid="voice-ptt"
                data-held={held ? '' : undefined}
                onPointerDown={pttPointerDown}
                onPointerUp={stopPtt}
                onPointerLeave={stopPtt}
                onPointerCancel={stopPtt}
                onKeyDown={pttKeyDown}
                onKeyUp={pttKeyUp}
              >
                {muted ? 'Hold to talk' : 'Release to pause'}
              </Button>
            ) : (
              <Button
                variant={canInterrupt ? 'secondary' : 'primary'}
                icon={primaryIcon}
                className={s.primary}
                data-testid="voice-primary"
                onClick={primaryAction}
              >
                {primaryLabel}
              </Button>
            )}
            <Button variant="ghost" size="sm" icon="phone-off" onClick={() => closeVoiceStage(store)}>End</Button>
          </div>
          <p
            className={s.hints}
            title="Speak over Slate to interrupt hands-free; the echo check pauses playback briefly to reject Slate's own voice. Space, Interrupt or push-to-talk also stops speech."
          >
            Space interrupt while Slate speaks · M mute · Esc end
          </p>
        </footer>
      </div>
    </div>
  );
}
