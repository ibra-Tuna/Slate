import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { isBusy } from '../../store/slices/stream';
import { closeVoiceStage, expandVoice } from '../../voice/voiceActions';
import { resolveVoiceVisualState, useVoiceStore } from '../../voice/voiceStore';
import { useMainView } from '../settings/viewStore';
import s from './VoicePill.module.css';

const LABELS = { idle: 'Paused', listening: 'Listening', thinking: 'Thinking', talking: 'Speaking' } as const;

/**
 * Compact title-bar pill for voice mode: shown when minimized, while typing instead, or while
 * the user is on Settings/Models. Clicking it returns to Chat, reopens the composer voice panel
 * and resumes listening when the mic was muted by typing.
 */
export function VoicePill() {
  const store = useAppStoreApi();
  const view = useMainView(st => st.view);
  const open = useVoiceStore(st => st.open);
  const minimized = useVoiceStore(st => st.minimized);
  const typing = useVoiceStore(st => st.typing);
  const status = useVoiceStore(st => st.status);
  const backendState = useVoiceStore(st => st.backendState);
  const playbackActive = useVoiceStore(st => st.playbackActive);
  const muted = useVoiceStore(st => st.muted);
  const chatBusy = useAppStore(st => {
    for (const stream of Object.values(st.streams)) if (isBusy(stream)) return true;
    return false;
  });
  if (!open || !(minimized || typing || view !== 'chat')) return null;
  const visual = resolveVoiceVisualState({ open, status, backendState, muted, playbackActive, chatBusy });
  const label = status === 'error' ? 'Offline' : status === 'starting' ? 'Connecting' : LABELS[visual];
  const live = status === 'live' && visual !== 'idle';
  return (
    <div className={s.pill} data-state={visual} data-testid="voice-pill">
      <button type="button" className={s.expand} onClick={() => expandVoice(store)} aria-label={`Expand voice mode (${label})`}>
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
