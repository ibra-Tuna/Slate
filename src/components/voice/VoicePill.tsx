import { AnimatedIcon } from '../../design/icons/AnimatedIcon';
import { Icon } from '../../design/icons/Icon';
import { activeConversationId } from '../../store/slices/chat';
import { isBusy, streamOf } from '../../store/slices/stream';
import { useAppStore, useAppStoreApi } from '../../store/StoreProvider';
import { closeVoiceStage, expandVoice } from '../../voice/voiceActions';
import { resolveVoiceVisualState, useVoiceStore, voiceOwnsContext } from '../../voice/voiceStore';
import { useMainView } from '../settings/viewStore';
import s from './VoicePill.module.css';

const LABELS = { idle: 'Paused', listening: 'Listening', thinking: 'Thinking', talking: 'Speaking' } as const;

/**
 * Compact title-bar pill for voice mode: shown when minimized, while typing instead, while the
 * user is on Settings/Models, or when another tab/chat is on screen. Clicking it returns to the
 * owning chat, reopens the voice panel and resumes listening when the mic was muted by typing.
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
  const ownerTabId = useVoiceStore(st => st.ownerTabId);
  const ownerConversationId = useVoiceStore(st => st.ownerConversationId);
  const activeTabId = useAppStore(st => st.activeTabId);
  const activeConvId = useAppStore(st => activeConversationId(st, st.activeTabId));
  const ownerHere = voiceOwnsContext({ ownerTabId, ownerConversationId, dictating: false }, activeTabId, activeConvId);
  const ownerTitle = useAppStore(st => {
    const conv = ownerConversationId ? st.convMeta[ownerConversationId] ?? st.conversations.find(c => c.id === ownerConversationId) : undefined;
    const tab = ownerTabId ? st.tabs.find(t => t.id === ownerTabId) : undefined;
    return conv?.title || tab?.title || '';
  });
  const chatBusy = useAppStore(st => {
    if (!ownerTabId) return false;
    const stream = streamOf(st, ownerTabId);
    if (!isBusy(stream)) return false;
    return !ownerConversationId || stream.conversationId === ownerConversationId;
  });
  const approvals = useAppStore(st => st.approvals.filter(a => a.tabId === ownerTabId && (!ownerConversationId || a.conversationId === ownerConversationId)).length);
  if (!open || !(minimized || typing || view !== 'chat' || !ownerHere)) return null;
  const visual = resolveVoiceVisualState({ open, status, backendState, muted, playbackActive, chatBusy });
  const label = status === 'error' ? 'Offline' : status === 'starting' ? 'Connecting' : LABELS[visual];
  const live = status === 'live' && visual !== 'idle';
  const approvalNote = approvals > 0 ? `, ${approvals} ${approvals === 1 ? 'approval' : 'approvals'} waiting` : '';
  const where = ownerHere || !ownerTitle ? '' : ` in ${ownerTitle}`;
  return (
    <div className={s.pill} data-state={visual} data-testid="voice-pill">
      <button
        type="button"
        className={s.expand}
        onClick={() => expandVoice(store)}
        aria-label={`Expand voice mode (${label})${approvalNote}`}
        title={ownerTitle ? `Voice is active in ${ownerTitle}${approvals ? ` · ${approvals} waiting approval${approvals === 1 ? '' : 's'}` : ''}` : undefined}
      >
        <AnimatedIcon
          name={visual === 'listening' || visual === 'talking' ? 'voice-wave' : 'voice-orb'}
          size={14}
          paused={!live}
        />
        <span className={s.label}>{label}</span>
        {approvals > 0 && (
          <span className={s.approvalBadge} aria-hidden="true">
            <Icon name="shield" size={12} />
            {approvals}
          </span>
        )}
        {!ownerHere && ownerTitle && <span className={s.where}>{where.trim()}</span>}
      </button>
      <button
        type="button"
        className={s.endBtn}
        onClick={() => closeVoiceStage()}
        aria-label="End voice session"
        title="End voice session"
      >
        <Icon name="phone-off" size={14} />
      </button>
    </div>
  );
}
