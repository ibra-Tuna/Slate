import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { m } from 'motion/react';
import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { focusOldestApproval } from '../../lib/approvalFocus';
import { Button } from '../../primitives/Button';
import { IconButton } from '../../primitives/IconButton';
import { useLayer } from '../../primitives/LayerStackProvider';
import { Segmented } from '../../primitives/Segmented';
import { Toggle } from '../../primitives/Toggle';
import { prefersReducedMotion } from '../../lib/motionPref';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { isBusy } from '../../store/slices/stream';
import {
  beginPushToTalk, closeVoiceStage, endPushToTalk, interruptVoice,
  retryVoiceSession, setVoiceGain, setVoiceMuted,
} from '../../voice/voiceRuntime';
import {
  parseVoiceStyle, resolveVoiceVisualState, useVoiceStore, voiceLevels, type VoiceStageState, type VoiceStyle,
} from '../../voice/voiceStore';
import { useMainView } from '../settings/viewStore';
import { VoiceVisualizer } from './VoiceVisualizer';
import s from './VoiceStage.module.css';

const STYLE_OPTIONS = [
  { value: 'orb', label: 'Orb' },
  { value: 'wave', label: 'Wave' },
  { value: 'pillars', label: 'Pillars' },
] as const;
const STYLE_LABELS: Record<VoiceStyle, string> = { orb: 'Orb', wave: 'Wave', pillars: 'Pillars' };
const STYLE_ORDER: readonly VoiceStyle[] = ['orb', 'wave', 'pillars'];

const HEADINGS: Record<VoiceStageState, string> = {
  idle: 'Voice ready',
  listening: 'Listening',
  thinking: 'Thinking',
  talking: 'Speaking',
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest('input, textarea')) return true;
  return target.isContentEditable || target.closest('[contenteditable="true"], [contenteditable=""]') !== null;
}

/**
 * Floating, non-modal voice panel: orb/wave/pillars canvas, live captions and voice controls.
 * It sits over the workspace below the title bar but never covers the shell with a scrim or
 * makes the title bar, rail or panes inert, so the window stays draggable and the rest of Slate
 * stays clickable while voice mode is open.
 */
export function VoiceStage() {
  const store = useAppStoreApi();
  const open = useVoiceStore(st => st.open);
  const minimized = useVoiceStore(st => st.minimized);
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
  const autoSpeak = useAppStore(st => st.settings.voice.autoSpeak);
  const micGain = useAppStore(st => st.settings.voice.micGain ?? 1);
  const update = useAppStore(st => st.updateSettings);

  const [popoverOpen, setPopoverOpen] = useState(false);
  const pttRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverAnchorRef = useRef<HTMLDivElement>(null);
  const meterRef = useRef<HTMLSpanElement>(null);

  const visual = resolveVoiceVisualState({ open, status, backendState, muted, playbackActive, chatBusy });
  const live = status === 'live' && Boolean(sessionId);
  const canInterrupt = live && (visual === 'thinking' || visual === 'talking');

  useLayer(open && !minimized, { kind: 'voiceStage', onEscape: () => closeVoiceStage(store) });
  useLayer(open && !minimized && popoverOpen, { kind: 'popover', returnFocus: true, onEscape: () => setPopoverOpen(false) });

  useEffect(() => {
    if (!open || minimized) return;
    containerRef.current?.focus({ preventScroll: true });
  }, [open, minimized]);

  // Stage-scoped keys documented in the shortcuts sheet: M mute, Space interrupt. They only apply
  // while focus is inside the voice panel (or on the page body), so other controls keep their keys.
  useEffect(() => {
    if (!open || minimized) return;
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
  }, [open, minimized, store]);

  // Clicking anywhere outside the audio popover closes it (Escape is handled by the layer stack).
  useEffect(() => {
    if (!popoverOpen) return;
    const onDown = (e: PointerEvent) => {
      if (popoverAnchorRef.current && !popoverAnchorRef.current.contains(e.target as Node)) setPopoverOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [popoverOpen]);

  // Live input meter inside the audio popover, read straight from the audio buffer.
  useEffect(() => {
    if (!popoverOpen) return;
    const updateMeter = () => {
      let sum = 0;
      for (let i = 0; i < voiceLevels.mic.length; i += 1) sum += voiceLevels.mic[i] ?? 0;
      const level = Math.min(1, (sum / voiceLevels.mic.length) * 2.2);
      if (meterRef.current) meterRef.current.style.width = `${Math.round(level * 100)}%`;
    };
    if (prefersReducedMotion()) {
      updateMeter();
      return;
    }
    let raf = 0;
    const tick = () => {
      updateMeter();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [popoverOpen]);

  if (!open || minimized) return null;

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

  const heading = status === 'error' && !sessionId
    ? 'Voice unavailable'
    : status === 'starting'
      ? 'Starting voice…'
      : visual === 'idle' && muted
        ? 'Microphone paused'
        : HEADINGS[visual];

  const caption = status === 'error'
    ? 'The local voice session could not start.'
    : status === 'starting'
      ? 'Preparing the local microphone and speech model.'
      : visual === 'listening'
        ? pushToTalk
          ? 'Hold the talk button while you speak.'
          : 'Speak naturally; pauses send each phrase to the conversation.'
        : visual === 'thinking'
          ? 'Transcribing or waiting for the reply.'
          : visual === 'talking'
            ? 'Playing the assistant reply.'
            : muted
              ? 'Microphone is paused. Start listening to talk again.'
              : 'Start listening to talk.';

  const transcript = visual === 'talking' ? lastReply : partial || lastTranscript;

  const cycleStyle = () => {
    const next = STYLE_ORDER[(STYLE_ORDER.indexOf(style) + 1) % STYLE_ORDER.length]!;
    update({ voice: { style: next } });
  };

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
  const primaryLabel = canInterrupt && !pushToTalk ? 'Interrupt' : muted || !live ? 'Start listening' : 'Mute';
  const primaryIcon = canInterrupt && !pushToTalk ? 'square' : muted || !live ? 'mic' : 'mic-off';

  const openSettings = () => {
    closeVoiceStage(store);
    useMainView.getState().setView('settings', 'voice');
  };

  return (
    <div className={s.layer}>
      <m.div
        ref={containerRef}
        className={s.surface}
        role="dialog"
        aria-label="Voice mode"
        tabIndex={-1}
        data-state={visual}
        data-status={status}
        data-testid="voice-stage"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
      >
        <header className={s.top}>
          <div className={s.topLeft}>
            <span className={s.voiceLabel}>Voice</span>
            <span className={s.statusBadge} data-live={live && visual !== 'idle' ? '' : undefined} data-testid="voice-status">
              <span className={s.statusDot} aria-hidden="true" />
              {statusWord}
            </span>
          </div>
          <div className={s.topRight}>
            <span className={s.transport}>{pushToTalk ? 'Push to talk' : 'Hands-free'}</span>
            <IconButton
              label="Minimize voice mode" icon="minimize" size="sm"
              onClick={() => useVoiceStore.setState({ minimized: true })}
            />
          </div>
        </header>

        <main className={s.stage}>
          <VoiceVisualizer state={visual} style={style} />
          <div className={s.copy}>
            <h1 className={s.heading}>{heading}</h1>
            <p className={s.caption}>{caption}</p>
            <p className={s.transcript} data-testid="voice-transcript" data-empty={transcript ? undefined : ''}>
              {transcript || '\u00a0'}
            </p>
          </div>

          {approvals.length > 0 && (
            <div className={s.approvalPanel} role="status" data-testid="voice-approvals">
              <div className={s.approvalText}>
                <Icon name="shield" size={14} />
                <span>Slate needs your approval{approvals.length > 1 ? ` (${approvals.length})` : ''}</span>
              </div>
              <div className={s.errorActions}>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    // UI-4: minimize the stage first so the approval card is visible, then focus it.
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
              <div className={s.errorActions}>
                <Button size="sm" variant="ghost" onClick={openSettings}>Output device settings</Button>
              </div>
            </div>
          )}

          {error && (
            <div className={s.errorPanel} role="alert" data-testid="voice-error">
              <div className={s.errorText}>
                <Icon name="alert" size={14} />
                <span>{error}</span>
              </div>
              <div className={s.errorActions}>
                <Button size="sm" variant="secondary" icon="refresh" onClick={() => retryVoiceSession(store)}>Retry</Button>
                <Button size="sm" variant="ghost" onClick={openSettings}>Voice settings</Button>
              </div>
            </div>
          )}
        </main>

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
            <Button variant="ghost" size="sm" icon="sliders" onClick={cycleStyle} aria-label={`Change visualizer style (current: ${STYLE_LABELS[style]})`}>
              {`Style: ${STYLE_LABELS[style]}`}
            </Button>
            <div className={s.popoverAnchor} ref={popoverAnchorRef}>
              <Button
                variant={popoverOpen ? 'secondary' : 'ghost'}
                size="sm"
                icon="settings"
                aria-expanded={popoverOpen}
                aria-haspopup="dialog"
                onClick={() => setPopoverOpen(v => !v)}
              >
                Audio settings
              </Button>
              {popoverOpen && (
                <div className={s.popover} role="dialog" aria-label="Audio settings" data-testid="voice-audio-popover">
                  <div className={s.popRow}>
                    <label className={s.popLabel} htmlFor="voice-stage-gain">Mic gain</label>
                    <span className={s.value}>{`${micGain.toFixed(1)}×`}</span>
                  </div>
                  <input
                    id="voice-stage-gain"
                    className={s.range}
                    type="range"
                    min={0}
                    max={4}
                    step={0.1}
                    value={micGain}
                    onChange={e => {
                      const gain = Number(e.target.value);
                      update({ voice: { micGain: gain } });
                      // CODE-42: apply the gain to the running capture stream, not only next time.
                      setVoiceGain(gain);
                    }}
                  />
                  <div className={s.popRow}>
                    <span className={s.popLabel}>Input level</span>
                  </div>
                  <div className={s.meterTrack} aria-hidden="true">
                    <span ref={meterRef} className={s.meterFill} />
                  </div>
                  <div className={s.popDivider} />
                  <div className={s.popRow}>
                    <span className={s.popLabel}>Speak replies</span>
                    <Toggle
                      checked={autoSpeak}
                      onChange={v => update({ voice: { autoSpeak: v } })}
                      label="Speak replies automatically"
                    />
                  </div>
                  <div className={s.popDivider} />
                  <span className={s.popLabel}>Visualizer</span>
                  <Segmented
                    label="Voice visualizer"
                    value={style}
                    options={STYLE_OPTIONS}
                    onChange={v => update({ voice: { style: v } })}
                  />
                  <div className={s.popDivider} />
                  <Button size="sm" variant="ghost" icon="settings" onClick={openSettings}>All voice settings</Button>
                </div>
              )}
            </div>
            <Button variant="ghost" size="sm" icon="phone-off" onClick={() => closeVoiceStage(store)}>End</Button>
          </div>
          <p className={s.hints}>
            <AnimatedIcon name="voice-wave" size={14} paused={!live} />
            Space interrupt · M mute · Esc end
          </p>
        </footer>
      </m.div>
    </div>
  );
}
