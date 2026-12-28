import { useEffect, useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Icon } from '../../design/icons/Icon';
import { focusOldestApproval } from '../../lib/approvalFocus';
import { Button } from '../../primitives/Button';
import { IconButton } from '../../primitives/IconButton';
import { useLayer } from '../../primitives/LayerStackProvider';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { isBusy } from '../../store/slices/stream';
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
 * In-flow composer voice panel: replaces the text composer while voice mode is active on Chat.
 * Transport only — status, visualizer, transcript when there is text, approval/notice/error
 * panels with one action each, Listen/Mute/Interrupt + End, minimize, tiny key hints.
 * Microphone gain, auto-speak, push-to-talk, visualizer style, devices, VAD and engine/model
 * choices live in Settings → Voice only.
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

  const chatBusy = useAppStore(st => {
    for (const stream of Object.values(st.streams)) if (isBusy(stream)) return true;
    return false;
  });
  const approvals = useAppStore(st => st.approvals);
  const oldestApproval = useMemo(
    () => (approvals.length ? [...approvals].sort((a, b) => a.requestedAt - b.requestedAt)[0] : undefined),
    [approvals],
  );
  const style = useAppStore(st => parseVoiceStyle(st.settings.voice.style));
  const pushToTalk = useAppStore(st => st.settings.voice.pushToTalk);

  const pttRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const visual = resolveVoiceVisualState({ open, status, backendState, muted, playbackActive, chatBusy });
  const live = status === 'live' && Boolean(sessionId);
  const canInterrupt = live && (visual === 'thinking' || visual === 'talking');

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

  const transcript = visual === 'talking' ? lastReply : partial || lastTranscript;

  const startPtt = () => {
    if (pttRef.current) return;
    pttRef.current = true;
    void beginPushToTalk();
  };
  const stopPtt = () => {
    if (!pttRef.current) return;
    pttRef.current = false;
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
          </div>
          <div className={s.topRight}>
            <Button size="sm" variant="ghost" onClick={() => typeInstead(store)}>Type instead</Button>
            <IconButton
              label="Minimize voice mode" icon="minimize" size="sm"
              onClick={() => useVoiceStore.setState({ minimized: true })}
            />
          </div>
        </header>

        <div className={s.stage}>
          <VoiceVisualizer state={visual} style={style} />
          {transcript && <p className={s.transcript} data-testid="voice-transcript">{transcript}</p>}

          {approvals.length > 0 && (
            <div className={s.approvalPanel} role="status" data-testid="voice-approvals">
              <div className={s.approvalText}>
                <Icon name="shield" size={14} />
                <span>Slate needs your approval{approvals.length > 1 ? ` (${approvals.length})` : ''}</span>
              </div>
              <div className={s.panelActions}>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    // UI-4: minimize the panel first so the approval card is visible, then focus it.
                    useVoiceStore.setState({ minimized: true });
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
            <div className={s.errorPanel} role="alert" data-testid="voice-error">
              <div className={s.errorText}>
                <Icon name="alert" size={14} />
                <span>{error}</span>
              </div>
              <div className={s.panelActions}>
                <Button size="sm" variant="secondary" icon="refresh" onClick={() => retryVoiceSession(store)}>Retry</Button>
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
                data-held={pttRef.current ? '' : undefined}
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
          <p className={s.hints}>Space interrupt · M mute · Esc end</p>
        </footer>
      </div>
    </div>
  );
}
