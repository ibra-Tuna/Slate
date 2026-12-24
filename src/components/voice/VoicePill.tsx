import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { useAppStore } from '../../store/StoreProvider';
import { isBusy } from '../../store/slices/stream';
import { closeVoiceStage } from '../../voice/voiceActions';
import { resolveVoiceVisualState, useVoiceStore } from '../../voice/voiceStore';
import s from './VoicePill.module.css';

const LABELS = { idle: 'Paused', listening: 'Listening', thinking: 'Thinking', talking: 'Speaking' } as const;

/** Compact title-bar pill for the minimized voice stage; expands on click. */
export function VoicePill() {
  const open = useVoiceStore(st => st.open);
  const minimized = useVoiceStore(st => st.minimized);
  const status = useVoiceStore(st => st.status);
  const backendState = useVoiceStore(st => st.backendState);
  const playbackActive = useVoiceStore(st => st.playbackActive);
  const muted = useVoiceStore(st => st.muted);
  const chatBusy = useAppStore(st => {
    for (const stream of Object.values(st.streams)) if (isBusy(stream)) return true;
    return false;
  });
  if (!open || !minimized) return null;
  const visual = resolveVoiceVisualState({ open, status, backendState, muted, playbackActive, chatBusy });
  const label = LABELS[visual];
  const live = status === 'live' && visual !== 'idle';
  return (
    <div className={s.pill} data-state={visual} data-testid="voice-pill">
      <button type="button" className={s.expand} onClick={() => useVoiceStore.setState({ minimized: false })} aria-label={`Expand voice mode (${label})`}>
        <AnimatedIcon
          name={visual === 'listening' || visual === 'talking' ? 'voice-wave' : 'voice-orb'}
          size={14}
          paused={!live}
        />
        <span className={s.label}>{label}</span>
      </button>
      <button type="button" className={s.endBtn} onClick={() => closeVoiceStage()} aria-label="End voice session">
        <Icon name="phone-off" size={14} />
      </button>
    </div>
  );
}
